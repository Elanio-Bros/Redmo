//! Native FTP / FTPS file-sync backend over `suppaftp` + `rustls` (MIT/Apache-2.0, zero OpenSSL).
//!
//! Supports:
//! - Explicit FTPS (`ftps-explicit`, default — port 21 + `AUTH TLS` + `PROT P`)
//! - Implicit FTPS (`ftps-implicit` — port 990)
//! - Plain FTP (`ftp` — unencrypted, with UI warning)
//! - Passive mode (PASV) by default
//! - Optional self-signed certificate acceptance for self-hosted servers
//! - Atomic writes via sibling `.readest-tmp-*` upload + `RNFR`/`RNTO` rename

use std::str::FromStr;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{ClientConfig, DigitallySignedStruct, Error as RustlsError, RootCertStore, SignatureScheme};
use serde::{Deserialize, Serialize};
use suppaftp::list::File as FtpListFile;
use suppaftp::tokio::{AsyncRustlsConnector, AsyncRustlsFtpStream};
use suppaftp::types::{FileType, Mode};
use suppaftp::{FtpError, Status};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const TEMP_PREFIX: &str = ".readest-tmp-";

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FtpConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: String,
    /// `"ftps-explicit"` | `"ftps-implicit"` | `"ftp"`
    pub security: String,
    #[serde(default)]
    pub allow_self_signed_cert: bool,
}

impl std::fmt::Debug for FtpConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("FtpConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &"[REDACTED]")
            .field("security", &self.security)
            .field("allow_self_signed_cert", &self.allow_self_signed_cert)
            .finish()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FtpListEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub size: Option<u64>,
    pub last_modified: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FtpStatResult {
    pub size: Option<u64>,
}

/// Custom certificate verifier used only when the user explicitly opts into
/// `allowSelfSignedCert` for a self-hosted FTPS server.
#[derive(Debug)]
struct NoCertificateVerification;

impl ServerCertVerifier for NoCertificateVerification {
    fn verify_server_cert(
        &self,
        _end_entity: &CertificateDer<'_>,
        _intermediates: &[CertificateDer<'_>],
        _server_name: &ServerName<'_>,
        _ocsp_response: &[u8],
        _now: UnixTime,
    ) -> Result<ServerCertVerified, RustlsError> {
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &CertificateDer<'_>,
        _dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, RustlsError> {
        Ok(HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![
            SignatureScheme::RSA_PKCS1_SHA1,
            SignatureScheme::ECDSA_SHA1_Legacy,
            SignatureScheme::RSA_PKCS1_SHA256,
            SignatureScheme::ECDSA_NISTP256_SHA256,
            SignatureScheme::RSA_PKCS1_SHA384,
            SignatureScheme::ECDSA_NISTP384_SHA384,
            SignatureScheme::RSA_PKCS1_SHA512,
            SignatureScheme::ECDSA_NISTP521_SHA512,
            SignatureScheme::RSA_PSS_SHA256,
            SignatureScheme::RSA_PSS_SHA384,
            SignatureScheme::RSA_PSS_SHA512,
            SignatureScheme::ED25519,
            SignatureScheme::ED448,
        ]
    }
}

fn build_tls_connector(allow_self_signed: bool) -> AsyncRustlsConnector {
    let config = if allow_self_signed {
        ClientConfig::builder()
            .dangerous()
            .with_custom_certificate_verifier(Arc::new(NoCertificateVerification))
            .with_no_client_auth()
    } else {
        let root_store =
            RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        ClientConfig::builder()
            .with_root_certificates(root_store)
            .with_no_client_auth()
    };
    AsyncRustlsConnector::from(suppaftp::tokio_rustls::TlsConnector::from(Arc::new(config)))
}

fn map_ftp_error(op: &str, err: FtpError) -> String {
    match &err {
        FtpError::UnexpectedResponse(resp) => match resp.status {
            Status::NotLoggedIn
            | Status::InvalidCredentials
            | Status::LoginNeedAccount
            | Status::StoringNeedAccount => {
                format!("AUTH_FAILED: {op}: {err}")
            }
            Status::FileUnavailable | Status::BadFilename => {
                format!("NOT_FOUND: {op}: {err}")
            }
            _ => format!("UNKNOWN: {op}: {err}"),
        },
        FtpError::ConnectionError(_) | FtpError::SecureError(_) => {
            format!("NETWORK: {op}: {err}")
        }
        _ => format!("UNKNOWN: {op}: {err}"),
    }
}

fn normalize_remote_path(path: &str) -> String {
    let trimmed = path.trim();
    if trimmed.is_empty() || trimmed == "/" {
        return "/".to_string();
    }
    let with_leading = if trimmed.starts_with('/') {
        trimmed.to_string()
    } else {
        format!("/{trimmed}")
    };
    with_leading.trim_end_matches('/').to_string()
}

fn parent_remote_dir(path: &str) -> String {
    let norm = normalize_remote_path(path);
    match norm.rfind('/') {
        Some(0) | None => "/".to_string(),
        Some(idx) => norm[..idx].to_string(),
    }
}

fn make_temp_remote_path(target: &str) -> String {
    let parent = parent_remote_dir(target);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let suffix = format!("{TEMP_PREFIX}{nanos:x}-{}", uuid::Uuid::new_v4().simple());
    if parent == "/" {
        format!("/{suffix}")
    } else {
        format!("{parent}/{suffix}")
    }
}

async fn connect_ftp(cfg: &FtpConfig) -> Result<AsyncRustlsFtpStream, String> {
    let host = cfg.host.trim();
    if host.is_empty() {
        return Err("NETWORK: FTP host is empty".to_string());
    }
    let addr = format!("{host}:{}", cfg.port);

    let mut stream = match cfg.security.as_str() {
        "ftps-implicit" => {
            let connector = build_tls_connector(cfg.allow_self_signed_cert);
            AsyncRustlsFtpStream::connect_secure_implicit(&addr, connector, host)
                .await
                .map_err(|e| map_ftp_error("connect_implicit", e))?
        }
        "ftp" => AsyncRustlsFtpStream::connect(&addr)
            .await
            .map_err(|e| map_ftp_error("connect", e))?,
        _ => {
            // Default: explicit FTPS (AUTH TLS + PROT P)
            let connector = build_tls_connector(cfg.allow_self_signed_cert);
            let plain = AsyncRustlsFtpStream::connect(&addr)
                .await
                .map_err(|e| map_ftp_error("connect", e))?;
            plain
                .into_secure(connector, host)
                .await
                .map_err(|e| map_ftp_error("into_secure", e))?
        }
    };

    stream.set_mode(Mode::Passive);
    stream
        .login(cfg.username.trim(), &cfg.password)
        .await
        .map_err(|e| map_ftp_error("login", e))?;
    stream
        .transfer_type(FileType::Binary)
        .await
        .map_err(|e| map_ftp_error("transfer_type", e))?;
    Ok(stream)
}

async fn ensure_dir_recursive(stream: &mut AsyncRustlsFtpStream, path: &str) -> Result<(), String> {
    let norm = normalize_remote_path(path);
    if norm == "/" {
        return Ok(());
    }
    let mut acc = String::new();
    for segment in norm.split('/').filter(|s| !s.is_empty()) {
        acc.push('/');
        acc.push_str(segment);
        match stream.mkdir(&acc).await {
            Ok(()) => {}
            Err(FtpError::UnexpectedResponse(resp)) if resp.status == Status::FileUnavailable => {
                // 550 commonly means directory already exists on FTP servers.
            }
            Err(e) => return Err(map_ftp_error("mkdir", e)),
        }
    }
    Ok(())
}

async fn remove_dir_recursive_inner(
    stream: &mut AsyncRustlsFtpStream,
    dir: &str,
) -> Result<(), String> {
    let norm = normalize_remote_path(dir);
    let lines = match stream.list(Some(&norm)).await {
        Ok(l) => l,
        Err(FtpError::UnexpectedResponse(resp)) if resp.status == Status::FileUnavailable => {
            return Ok(());
        }
        Err(e) => return Err(map_ftp_error("list_for_delete", e)),
    };

    for line in lines {
        if let Ok(parsed) = FtpListFile::from_str(&line) {
            let name = parsed.name().to_string();
            if name == "." || name == ".." || name.is_empty() {
                continue;
            }
            let child = if norm == "/" {
                format!("/{name}")
            } else {
                format!("{norm}/{name}")
            };
            if parsed.is_directory() {
                Box::pin(remove_dir_recursive_inner(stream, &child)).await?;
            } else {
                let _ = stream.rm(&child).await;
            }
        }
    }

    match stream.rmdir(&norm).await {
        Ok(()) => Ok(()),
        Err(FtpError::UnexpectedResponse(resp)) if resp.status == Status::FileUnavailable => Ok(()),
        Err(e) => Err(map_ftp_error("rmdir", e)),
    }
}

#[tauri::command]
pub async fn ftp_test_connection(config: FtpConfig, root_path: String) -> Result<bool, String> {
    let mut stream = connect_ftp(&config).await?;
    let norm = normalize_remote_path(&root_path);
    if norm != "/" {
        if let Err(e) = stream.cwd(&norm).await {
            let _ = stream.quit().await;
            return Err(map_ftp_error("cwd", e));
        }
    }
    let _ = stream.quit().await;
    Ok(true)
}

#[tauri::command]
pub async fn ftp_list(config: FtpConfig, path: String) -> Result<Vec<FtpListEntry>, String> {
    let mut stream = connect_ftp(&config).await?;
    let norm = normalize_remote_path(&path);
    let lines = match stream.list(Some(&norm)).await {
        Ok(l) => l,
        Err(e) => {
            let _ = stream.quit().await;
            return Err(map_ftp_error("list", e));
        }
    };
    let _ = stream.quit().await;

    let mut entries = Vec::new();
    for line in lines {
        if let Ok(file) = FtpListFile::from_str(&line) {
            let name = file.name().to_string();
            if name == "." || name == ".." || name.is_empty() || name.starts_with(TEMP_PREFIX) {
                continue;
            }
            let entry_path = if norm == "/" {
                format!("/{name}")
            } else {
                format!("{norm}/{name}")
            };
            entries.push(FtpListEntry {
                name,
                path: entry_path,
                is_directory: file.is_directory(),
                size: if file.is_directory() {
                    None
                } else {
                    Some(file.size() as u64)
                },
                last_modified: Some(format!("{:?}", file.modified())),
            });
        }
    }
    Ok(entries)
}

#[tauri::command]
pub async fn ftp_stat(config: FtpConfig, path: String) -> Result<Option<FtpStatResult>, String> {
    let mut stream = connect_ftp(&config).await?;
    let norm = normalize_remote_path(&path);
    let res = match stream.size(&norm).await {
        Ok(sz) => Ok(Some(FtpStatResult {
            size: Some(sz as u64),
        })),
        Err(FtpError::UnexpectedResponse(resp)) if resp.status == Status::FileUnavailable => {
            Ok(None)
        }
        Err(e) => Err(map_ftp_error("size", e)),
    };
    let _ = stream.quit().await;
    res
}

#[tauri::command]
pub async fn ftp_read_bytes(config: FtpConfig, path: String) -> Result<Option<Vec<u8>>, String> {
    let mut stream = connect_ftp(&config).await?;
    let norm = normalize_remote_path(&path);
    let res = match stream.retr_as_stream(&norm).await {
        Ok(mut data_stream) => {
            let mut buf = Vec::new();
            let read_res = data_stream.read_to_end(&mut buf).await;
            let finalize_res = stream.finalize_retr_stream(data_stream).await;
            match (read_res, finalize_res) {
                (Ok(_), Ok(())) => Ok(Some(buf)),
                (Err(e), _) => Err(format!("NETWORK: retr read: {e}")),
                (_, Err(e)) => Err(map_ftp_error("retr_finalize", e)),
            }
        }
        Err(FtpError::UnexpectedResponse(resp)) if resp.status == Status::FileUnavailable => {
            Ok(None)
        }
        Err(e) => Err(map_ftp_error("retr", e)),
    };
    let _ = stream.quit().await;
    res
}

#[tauri::command]
pub async fn ftp_write_bytes(
    config: FtpConfig,
    path: String,
    data: Vec<u8>,
) -> Result<(), String> {
    let mut stream = connect_ftp(&config).await?;
    let norm = normalize_remote_path(&path);
    let parent = parent_remote_dir(&norm);
    ensure_dir_recursive(&mut stream, &parent).await?;

    let tmp = make_temp_remote_path(&norm);
    let mut reader = data.as_slice();
    if let Err(e) = stream.put_file(&tmp, &mut reader).await {
        let _ = stream.quit().await;
        return Err(map_ftp_error("put_file", e));
    }
    if stream.rename(&tmp, &norm).await.is_err() {
        // Some FTP servers forbid RNTO over an existing file; remove target then retry.
        let _ = stream.rm(&norm).await;
        if let Err(e2) = stream.rename(&tmp, &norm).await {
            let _ = stream.rm(&tmp).await;
            let _ = stream.quit().await;
            return Err(map_ftp_error("rename", e2));
        }
    }
    let _ = stream.quit().await;
    Ok(())
}

#[tauri::command]
pub async fn ftp_mkdir_p(config: FtpConfig, paths: Vec<String>) -> Result<(), String> {
    let mut stream = connect_ftp(&config).await?;
    for path in paths {
        if let Err(e) = ensure_dir_recursive(&mut stream, &path).await {
            let _ = stream.quit().await;
            return Err(e);
        }
    }
    let _ = stream.quit().await;
    Ok(())
}

#[tauri::command]
pub async fn ftp_remove_dir_all(config: FtpConfig, path: String) -> Result<(), String> {
    let mut stream = connect_ftp(&config).await?;
    let res = remove_dir_recursive_inner(&mut stream, &path).await;
    let _ = stream.quit().await;
    res
}

#[tauri::command]
pub async fn ftp_upload_file(
    config: FtpConfig,
    remote_path: String,
    local_path: String,
) -> Result<bool, String> {
    let mut file = tokio::fs::File::open(&local_path)
        .await
        .map_err(|e| format!("NOT_FOUND: open local file {local_path}: {e}"))?;

    let mut stream = connect_ftp(&config).await?;
    let norm = normalize_remote_path(&remote_path);
    let parent = parent_remote_dir(&norm);
    ensure_dir_recursive(&mut stream, &parent).await?;

    let tmp = make_temp_remote_path(&norm);
    if let Err(e) = stream.put_file(&tmp, &mut file).await {
        let _ = stream.quit().await;
        return Err(map_ftp_error("put_file", e));
    }
    if stream.rename(&tmp, &norm).await.is_err() {
        let _ = stream.rm(&norm).await;
        if let Err(e2) = stream.rename(&tmp, &norm).await {
            let _ = stream.rm(&tmp).await;
            let _ = stream.quit().await;
            return Err(map_ftp_error("rename", e2));
        }
    }
    let _ = stream.quit().await;
    Ok(true)
}

#[tauri::command]
pub async fn ftp_download_file(
    config: FtpConfig,
    remote_path: String,
    local_path: String,
) -> Result<bool, String> {
    let maybe_bytes = ftp_read_bytes(config, remote_path).await?;
    let Some(bytes) = maybe_bytes else {
        return Ok(false);
    };
    let dest = std::path::Path::new(&local_path);
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| format!("UNKNOWN: create parent dir: {e}"))?;
    }
    let tmp_name = format!("{TEMP_PREFIX}{}", uuid::Uuid::new_v4().simple());
    let tmp_path = match dest.parent() {
        Some(parent) => parent.join(&tmp_name),
        None => std::path::PathBuf::from(&tmp_name),
    };
    let write_res: Result<(), String> = async {
        let mut file = tokio::fs::File::create(&tmp_path)
            .await
            .map_err(|e| format!("UNKNOWN: create temp file {}: {e}", tmp_path.display()))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("UNKNOWN: write temp file {}: {e}", tmp_path.display()))?;
        file.flush()
            .await
            .map_err(|e| format!("UNKNOWN: flush temp file {}: {e}", tmp_path.display()))?;
        Ok(())
    }
    .await;
    if let Err(err) = write_res {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(err);
    }
    if let Err(e) = tokio::fs::rename(&tmp_path, dest).await {
        let _ = tokio::fs::remove_file(&tmp_path).await;
        return Err(format!("UNKNOWN: rename temp file to {local_path}: {e}"));
    }
    Ok(true)
}
