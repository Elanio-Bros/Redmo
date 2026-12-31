// Native comic archive reader (CBR RAR4/RAR5, CB7, CBT) backed by `libarchive`
// (BSD-2-Clause, 100% AGPL-3.0 compatible via `compress-tools`).
//
// NEVER use RARLAB's proprietary `unrar` crate or `node-unrar-js`.
//
// Large (300MB+) and solid RAR5/7z archives are handled via a single streaming
// pass (`ArchiveIteratorBuilder`) paired with a bounded on-disk LRU cache
// under `<app_cache>/comic-cache/<cache_key>/`. Entries passed along the way to
// a target page are written directly to disk (never held in RAM) so direct page
// jumps and backward turns resolve in O(1) from disk without re-decompressing
// from page 1.

#[cfg(any(feature = "comic-archive", test))]
use std::cmp::Ordering;
use std::collections::HashMap;
use std::fs;
#[cfg(feature = "comic-archive")]
use std::fs::File;
#[cfg(feature = "comic-archive")]
use std::io::Write;
#[cfg(feature = "comic-archive")]
use std::path::Path;
use std::path::PathBuf;
#[cfg(feature = "comic-archive")]
use std::time::SystemTime;

#[cfg(feature = "comic-archive")]
use md5::{Digest, Md5};
use serde::Serialize;
use tauri::Manager;

#[cfg(feature = "comic-archive")]
use compress_tools::{list_archive_files, ArchiveContents, ArchiveIteratorBuilder};

/// Maximum total size of `<app_cache>/comic-cache/` before LRU eviction runs.
#[cfg(feature = "comic-archive")]
const MAX_CACHE_BYTES: u64 = 256 * 1024 * 1024; // 256 MiB
/// Target size after eviction (80% of cap) to avoid thrashing on every page turn.
#[cfg(feature = "comic-archive")]
const EVICT_TARGET_BYTES: u64 = MAX_CACHE_BYTES * 80 / 100;
/// Maximum header bytes buffered per image when measuring page dimensions.
#[cfg(feature = "comic-archive")]
const MEASURE_HEAD_LIMIT: usize = 256 * 1024;

#[cfg(any(feature = "comic-archive", test))]
const COMIC_IMAGE_EXTS: &[&str] = &[
    ".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg", ".jxl", ".avif",
];

#[derive(Debug, Clone, Serialize)]
pub struct ComicArchiveEntry {
    pub name: String,
    pub size: u64,
}

#[cfg(any(feature = "comic-archive", test))]
fn normalize_entry_name(name: &str) -> String {
    let replaced = name.replace('\\', "/");
    let mut s = replaced.as_str();
    while let Some(rest) = s.strip_prefix("./") {
        s = rest;
    }
    s.trim_start_matches('/').to_string()
}

#[cfg(any(feature = "comic-archive", test))]
fn is_comic_image_entry(name: &str) -> bool {
    if name.is_empty() || name.ends_with('/') {
        return false;
    }
    let normalized = normalize_entry_name(name);
    if normalized.is_empty() || normalized.starts_with("__MACOSX/") {
        return false;
    }
    let segments: Vec<&str> = normalized.split('/').collect();
    if segments
        .iter()
        .any(|seg| seg.is_empty() || seg.starts_with('.'))
    {
        return false;
    }
    let lower = segments
        .last()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    COMIC_IMAGE_EXTS.iter().any(|ext| lower.ends_with(ext))
}

#[cfg(feature = "comic-archive")]
fn is_comic_relevant_entry(name: &str) -> bool {
    if is_comic_image_entry(name) {
        return true;
    }
    let normalized = normalize_entry_name(name);
    normalized
        .rsplit('/')
        .next()
        .map(|base| base.eq_ignore_ascii_case("comicinfo.xml"))
        .unwrap_or(false)
}

/// Natural numeric comparator matching JS `Intl.Collator([], { numeric: true })`
/// applied segment-by-segment across `/`-delimited archive paths.
#[cfg(any(feature = "comic-archive", test))]
fn compare_natural_segment(a: &str, b: &str) -> Ordering {
    let mut ai = a.chars().peekable();
    let mut bi = b.chars().peekable();

    while let (Some(&ac), Some(&bc)) = (ai.peek(), bi.peek()) {
        if ac.is_ascii_digit() && bc.is_ascii_digit() {
            let mut a_num = String::new();
            while let Some(&c) = ai.peek() {
                if c.is_ascii_digit() {
                    a_num.push(c);
                    ai.next();
                } else {
                    break;
                }
            }
            let mut b_num = String::new();
            while let Some(&c) = bi.peek() {
                if c.is_ascii_digit() {
                    b_num.push(c);
                    bi.next();
                } else {
                    break;
                }
            }
            let a_trimmed = a_num.trim_start_matches('0');
            let b_trimmed = b_num.trim_start_matches('0');
            let cmp = a_trimmed
                .len()
                .cmp(&b_trimmed.len())
                .then_with(|| a_trimmed.cmp(b_trimmed))
                .then_with(|| a_num.len().cmp(&b_num.len()));
            if cmp != Ordering::Equal {
                return cmp;
            }
        } else {
            let cmp = ac
                .to_lowercase()
                .cmp(bc.to_lowercase())
                .then_with(|| ac.cmp(&bc));
            if cmp != Ordering::Equal {
                return cmp;
            }
            ai.next();
            bi.next();
        }
    }

    ai.peek().is_some().cmp(&bi.peek().is_some())
}

#[cfg(any(feature = "comic-archive", test))]
fn compare_natural_paths(a: &str, b: &str) -> Ordering {
    let a_parts: Vec<&str> = a.split('/').collect();
    let b_parts: Vec<&str> = b.split('/').collect();
    for (ap, bp) in a_parts.iter().zip(b_parts.iter()) {
        let cmp = compare_natural_segment(ap, bp);
        if cmp != Ordering::Equal {
            return cmp;
        }
    }
    a_parts.len().cmp(&b_parts.len())
}

#[cfg(any(feature = "comic-archive", test))]
fn classify_archive_error(err: impl std::fmt::Display) -> String {
    let msg = err.to_string();
    let lower = msg.to_ascii_lowercase();
    if lower.contains("passphrase") || lower.contains("password") || lower.contains("encrypted") {
        return format!(
            "ENCRYPTED: This comic archive is password-protected or encrypted ({msg})"
        );
    }
    if lower.contains("unsupported")
        && (lower.contains("method") || lower.contains("filter") || lower.contains("compression"))
    {
        return format!(
            "UNSUPPORTED_METHOD: This comic archive uses an unsupported compression method ({msg})"
        );
    }
    if lower.contains("corrupt")
        || lower.contains("truncat")
        || lower.contains("damaged")
        || lower.contains("unrecognized archive")
        || lower.contains("invalid")
        || lower.contains("premature end")
    {
        return format!("CORRUPTED: This comic archive appears to be corrupted or truncated ({msg})");
    }
    format!("IO_ERROR: {msg}")
}

fn sanitize_cache_key(cache_key: &str) -> String {
    let cleaned: String = cache_key
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "default".to_string()
    } else {
        cleaned
    }
}

#[cfg(feature = "comic-archive")]
fn hash_entry_filename(entry_name: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(entry_name.as_bytes());
    format!("{:x}.bin", hasher.finalize())
}

fn comic_cache_root<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("IO_ERROR: Failed to resolve app cache dir: {e}"))?;
    Ok(base.join("comic-cache"))
}

#[cfg(feature = "comic-archive")]
fn touch_cache_file(path: &Path) {
    if let Ok(f) = fs::OpenOptions::new().write(true).open(path) {
        let _ = f.set_modified(SystemTime::now());
    }
}

#[cfg(feature = "comic-archive")]
fn write_cache_file_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let write_res = (|| -> std::io::Result<()> {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    Ok(())
}

#[cfg(feature = "comic-archive")]
fn evict_lru_if_needed(cache_root: &Path) {
    let Ok(book_dirs) = fs::read_dir(cache_root) else {
        return;
    };
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut dir_paths: Vec<PathBuf> = Vec::new();
    let mut total_bytes: u64 = 0;

    for book_entry in book_dirs.flatten() {
        let book_path = book_entry.path();
        if !book_path.is_dir() {
            continue;
        }
        dir_paths.push(book_path.clone());
        let Ok(entries) = fs::read_dir(&book_path) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    let len = meta.len();
                    let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
                    total_bytes = total_bytes.saturating_add(len);
                    files.push((path, len, modified));
                }
            }
        }
    }

    if total_bytes <= MAX_CACHE_BYTES {
        return;
    }

    // Evict oldest-modified entries first until we drop below EVICT_TARGET_BYTES.
    files.sort_by_key(|(_, _, mtime)| *mtime);
    for (path, len, _) in files {
        if total_bytes <= EVICT_TARGET_BYTES {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            total_bytes = total_bytes.saturating_sub(len);
        }
    }

    // Prune any per-book cache directories that are now empty (`remove_dir` is a no-op if non-empty).
    for dir_path in dir_paths {
        let _ = fs::remove_dir(&dir_path);
    }
}

/// Lists non-directory entries in a comic archive (RAR4, RAR5, 7z, TAR, etc.).
#[tauri::command]
pub async fn comic_archive_list(file_path: String) -> Result<Vec<ComicArchiveEntry>, String> {
    #[cfg(not(feature = "comic-archive"))]
    {
        let _ = file_path;
        return Err(
            "UNSUPPORTED_METHOD: Native libarchive comic support was disabled at build time."
                .to_string(),
        );
    }

    #[cfg(feature = "comic-archive")]
    tauri::async_runtime::spawn_blocking(move || {
        let mut file = File::open(&file_path)
            .map_err(|e| format!("IO_ERROR: Failed to open comic archive: {e}"))?;
        let names = list_archive_files(&mut file).map_err(classify_archive_error)?;

        let mut entries: Vec<ComicArchiveEntry> = names
            .into_iter()
            .filter(|name| !name.is_empty() && !name.ends_with('/'))
            .filter(|name| {
                let normalized = normalize_entry_name(name);
                !normalized.starts_with("__MACOSX/")
            })
            .map(|name| ComicArchiveEntry { name, size: 1 })
            .collect();

        if !entries.iter().any(|e| is_comic_image_entry(&e.name)) {
            return Err("NO_IMAGES: This comic archive contains no supported image pages.".into());
        }

        entries.sort_by(|a, b| {
            compare_natural_paths(
                &normalize_entry_name(&a.name),
                &normalize_entry_name(&b.name),
            )
        });
        Ok(entries)
    })
    .await
    .map_err(|e| format!("IO_ERROR: Task join failed: {e}"))?
}

/// Extracts a single entry from a comic archive, using a bounded disk LRU cache
/// under `<app_cache>/comic-cache/<cache_key>/` so solid RAR5/CB7 and large
/// 300MB+ archives support fast direct page jumps without exhausting RAM.
#[tauri::command]
pub async fn comic_archive_extract_entry<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    file_path: String,
    entry_name: String,
    cache_key: String,
) -> Result<tauri::ipc::Response, String> {
    #[cfg(not(feature = "comic-archive"))]
    {
        let _ = (app, file_path, entry_name, cache_key);
        return Err(
            "UNSUPPORTED_METHOD: Native libarchive comic support was disabled at build time."
                .to_string(),
        );
    }

    #[cfg(feature = "comic-archive")]
    {
        let cache_root = comic_cache_root(&app)?;
        let safe_key = sanitize_cache_key(&cache_key);
        let book_cache_dir = cache_root.join(&safe_key);

        let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let target_normalized = normalize_entry_name(&entry_name);
            let target_cache_file = book_cache_dir.join(hash_entry_filename(&target_normalized));

            // Fast path: already extracted in the disk LRU cache.
            if let Ok(cached) = fs::read(&target_cache_file) {
                touch_cache_file(&target_cache_file);
                return Ok(cached);
            }

            let file = File::open(&file_path)
                .map_err(|e| format!("IO_ERROR: Failed to open comic archive: {e}"))?;
            let iter = ArchiveIteratorBuilder::new(file)
                .build()
                .map_err(classify_archive_error)?;

            let mut current_name: Option<String> = None;
            let mut current_is_target = false;
            let mut current_cache_path: Option<PathBuf> = None;
            let mut current_tmp_file: Option<(PathBuf, File)> = None;
            let mut target_buf: Vec<u8> = Vec::new();
            let mut found_target = false;
            let mut wrote_any_cache = false;

            for content in iter {
                match content {
                    ArchiveContents::StartOfEntry(name, _) => {
                        let normalized = normalize_entry_name(&name);
                        current_is_target =
                            name == entry_name || normalized == target_normalized;
                        current_name = Some(normalized.clone());
                        current_cache_path = None;
                        current_tmp_file = None;

                        if current_is_target {
                            target_buf.clear();
                        }

                        // Stream-cache entries encountered before (and including) the target
                        // directly to disk so solid archives never have to restart from page 1.
                        if is_comic_relevant_entry(&normalized) {
                            let dest = book_cache_dir.join(hash_entry_filename(&normalized));
                            if !dest.exists() {
                                if fs::create_dir_all(&book_cache_dir).is_ok() {
                                    let tmp = dest
                                        .with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
                                    if let Ok(f) = File::create(&tmp) {
                                        current_cache_path = Some(dest);
                                        current_tmp_file = Some((tmp, f));
                                    }
                                }
                            }
                        }
                    }
                    ArchiveContents::DataChunk(chunk) => {
                        if current_is_target {
                            target_buf.extend_from_slice(&chunk);
                        }
                        if let Some((_, ref mut f)) = current_tmp_file {
                            if f.write_all(&chunk).is_err() {
                                current_tmp_file = None;
                                current_cache_path = None;
                            }
                        }
                    }
                    ArchiveContents::EndOfEntry => {
                        if let (Some(dest), Some((tmp, f))) =
                            (current_cache_path.take(), current_tmp_file.take())
                        {
                            drop(f);
                            if fs::rename(&tmp, &dest).is_ok() {
                                wrote_any_cache = true;
                            } else {
                                let _ = fs::remove_file(&tmp);
                            }
                        }
                        if current_is_target {
                            found_target = true;
                            // Ensure target itself is persisted even if streaming file open failed.
                            if !target_cache_file.exists() {
                                if write_cache_file_atomic(&target_cache_file, &target_buf).is_ok()
                                {
                                    wrote_any_cache = true;
                                }
                            }
                            break;
                        }
                        current_name = None;
                    }
                    ArchiveContents::Err(err) => {
                        if let Some((tmp, f)) = current_tmp_file.take() {
                            drop(f);
                            let _ = fs::remove_file(&tmp);
                        }
                        return Err(classify_archive_error(err));
                    }
                }
            }

            if wrote_any_cache {
                evict_lru_if_needed(&cache_root);
            }

            if found_target {
                Ok(target_buf)
            } else {
                let _ = current_name;
                Err(format!(
                    "IO_ERROR: Entry not found in comic archive: {entry_name}"
                ))
            }
        })
        .await
        .map_err(|e| format!("IO_ERROR: Task join failed: {e}"))??;

        Ok(tauri::ipc::Response::new(bytes))
    }
}

/// Extracts only the first natural-sorted image entry for fast library cover generation.
#[tauri::command]
pub async fn comic_archive_extract_cover(
    file_path: String,
) -> Result<tauri::ipc::Response, String> {
    #[cfg(not(feature = "comic-archive"))]
    {
        let _ = file_path;
        return Err(
            "UNSUPPORTED_METHOD: Native libarchive comic support was disabled at build time."
                .to_string(),
        );
    }

    #[cfg(feature = "comic-archive")]
    {
        let bytes = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let mut list_file = File::open(&file_path)
                .map_err(|e| format!("IO_ERROR: Failed to open comic archive: {e}"))?;
            let names = list_archive_files(&mut list_file).map_err(classify_archive_error)?;

            let mut images: Vec<(String, String)> = names
                .into_iter()
                .filter(|n| is_comic_image_entry(n))
                .map(|raw| {
                    let norm = normalize_entry_name(&raw);
                    (raw, norm)
                })
                .collect();

            if images.is_empty() {
                return Err(
                    "NO_IMAGES: This comic archive contains no supported image pages.".into(),
                );
            }

            images.sort_by(|a, b| compare_natural_paths(&a.1, &b.1));
            let (target_raw, target_norm) = images.remove(0);

            let file = File::open(&file_path)
                .map_err(|e| format!("IO_ERROR: Failed to open comic archive: {e}"))?;
            let iter = ArchiveIteratorBuilder::new(file)
                .build()
                .map_err(classify_archive_error)?;

            let mut reading_target = false;
            let mut buf = Vec::new();
            let mut found = false;

            for content in iter {
                match content {
                    ArchiveContents::StartOfEntry(name, _) => {
                        reading_target =
                            name == target_raw || normalize_entry_name(&name) == target_norm;
                        if reading_target {
                            buf.clear();
                        }
                    }
                    ArchiveContents::DataChunk(chunk) => {
                        if reading_target {
                            buf.extend_from_slice(&chunk);
                        }
                    }
                    ArchiveContents::EndOfEntry => {
                        if reading_target {
                            found = true;
                            break;
                        }
                    }
                    ArchiveContents::Err(err) => return Err(classify_archive_error(err)),
                }
            }

            if found {
                Ok(buf)
            } else {
                Err("NO_IMAGES: Failed to extract cover image from comic archive.".into())
            }
        })
        .await
        .map_err(|e| format!("IO_ERROR: Task join failed: {e}"))??;

        Ok(tauri::ipc::Response::new(bytes))
    }
}

/// Clears the disk LRU cache directory for a single comic book.
#[tauri::command]
pub async fn comic_archive_clear_cache<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    cache_key: String,
) -> Result<(), String> {
    let cache_root = comic_cache_root(&app)?;
    let safe_key = sanitize_cache_key(&cache_key);
    let book_cache_dir = cache_root.join(safe_key);

    tauri::async_runtime::spawn_blocking(move || {
        if book_cache_dir.exists() {
            fs::remove_dir_all(&book_cache_dir)
                .map_err(|e| format!("IO_ERROR: Failed to clear comic cache: {e}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("IO_ERROR: Task join failed: {e}"))?
}

/// Measures `[width, height]` of each image entry in a non-ZIP comic archive
/// (CBR/CB7/CBT) by reading only up to `MEASURE_HEAD_LIMIT` bytes per image
/// during a single streaming pass (used by `comic_parser::get_comic_page_sizes`).
pub fn measure_archive_page_sizes(
    file_path: &str,
) -> Result<HashMap<String, [usize; 2]>, String> {
    #[cfg(not(feature = "comic-archive"))]
    {
        let _ = file_path;
        return Ok(HashMap::new());
    }

    #[cfg(feature = "comic-archive")]
    {
        let file = File::open(file_path).map_err(|e| format!("open failed: {e}"))?;
        let iter = ArchiveIteratorBuilder::new(file)
            .build()
            .map_err(classify_archive_error)?;
        let mut sizes = HashMap::new();
        let mut current_name: Option<String> = None;
        let mut head = Vec::new();
        let mut measured = false;

        for content in iter {
            match content {
                ArchiveContents::StartOfEntry(name, _) => {
                    let normalized = normalize_entry_name(&name);
                    if is_comic_image_entry(&normalized) {
                        current_name = Some(normalized);
                        head.clear();
                        measured = false;
                    } else {
                        current_name = None;
                    }
                }
                ArchiveContents::DataChunk(chunk) => {
                    if current_name.is_some() && !measured && head.len() < MEASURE_HEAD_LIMIT {
                        let remaining = MEASURE_HEAD_LIMIT - head.len();
                        let take = remaining.min(chunk.len());
                        head.extend_from_slice(&chunk[..take]);
                        if let Ok(dim) = imagesize::blob_size(&head) {
                            if let Some(ref name) = current_name {
                                sizes.insert(name.clone(), [dim.width, dim.height]);
                            }
                            measured = true;
                        }
                    }
                }
                ArchiveContents::EndOfEntry => {
                    if let Some(name) = current_name.take() {
                        if !measured && !head.is_empty() {
                            if let Ok(dim) = imagesize::blob_size(&head) {
                                sizes.insert(name, [dim.width, dim.height]);
                            }
                        }
                    }
                    head.clear();
                    measured = false;
                }
                ArchiveContents::Err(_) => break,
            }
        }
        Ok(sizes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn natural_path_ordering_matches_js_collator() {
        let mut paths = vec![
            "ch10/page2.jpg",
            "ch2/page10.jpg",
            "ch2/page2.jpg",
            "ch2/page1.jpg",
            "ch1/page1.jpg",
        ];
        paths.sort_by(|a, b| compare_natural_paths(a, b));
        assert_eq!(
            paths,
            vec![
                "ch1/page1.jpg",
                "ch2/page1.jpg",
                "ch2/page2.jpg",
                "ch2/page10.jpg",
                "ch10/page2.jpg",
            ]
        );
    }

    #[test]
    fn filters_macosx_and_hidden_entries() {
        assert!(is_comic_image_entry("001.jpg"));
        assert!(is_comic_image_entry("./vol1/002.WEBP"));
        assert!(!is_comic_image_entry("__MACOSX/._001.jpg"));
        assert!(!is_comic_image_entry(".thumbnails/001.jpg"));
        assert!(!is_comic_image_entry("ComicInfo.xml"));
        assert!(!is_comic_image_entry("folder/"));
    }

    #[test]
    fn classifies_archive_errors_cleanly() {
        assert!(classify_archive_error("Passphrase required for this entry").starts_with("ENCRYPTED:"));
        assert!(classify_archive_error("Truncated RAR file data").starts_with("CORRUPTED:"));
        assert!(classify_archive_error("Unsupported compression method").starts_with("UNSUPPORTED_METHOD:"));
    }
}
