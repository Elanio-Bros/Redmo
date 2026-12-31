import { describe, expect, it } from 'vitest';
import {
  hasSyncFilesInFolder,
  migrateSyncFolderFiles,
  type SyncMigrationFs,
} from '@/services/sync/providers/local/syncFolderMigration';

function createMemoryMigrationFs(initial: Record<string, string>): {
  fs: SyncMigrationFs;
  files: Map<string, string>;
} {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const files = new Map<string, string>(
    Object.entries(initial).map(([k, v]) => [norm(k), v]),
  );
  const dirs = new Set<string>();

  const registerParents = (p: string) => {
    const parts = norm(p).split('/');
    for (let i = 1; i < parts.length; i++) {
      dirs.add(parts.slice(0, i).join('/'));
    }
  };
  for (const k of files.keys()) registerParents(k);

  const fs: SyncMigrationFs = {
    async exists(p) {
      const n = norm(p);
      return files.has(n) || dirs.has(n);
    },
    async readDir(p) {
      const prefix = `${norm(p)}/`;
      const seen = new Map<string, boolean>();
      for (const k of files.keys()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const idx = rest.indexOf('/');
        if (idx === -1) seen.set(rest, false);
        else seen.set(rest.slice(0, idx), true);
      }
      for (const d of dirs) {
        if (!d.startsWith(prefix)) continue;
        const rest = d.slice(prefix.length);
        const idx = rest.indexOf('/');
        const name = idx === -1 ? rest : rest.slice(0, idx);
        if (name) seen.set(name, true);
      }
      return Array.from(seen.entries()).map(([name, isDirectory]) => ({ name, isDirectory }));
    },
    async mkdir(p) {
      const n = norm(p);
      dirs.add(n);
      registerParents(n);
    },
    async copyFile(from, to) {
      const val = files.get(norm(from));
      if (val === undefined) throw new Error(`ENOENT: ${from}`);
      const dest = norm(to);
      files.set(dest, val);
      registerParents(dest);
    },
    async remove(p) {
      const n = norm(p);
      const prefix = `${n}/`;
      for (const k of Array.from(files.keys())) {
        if (k === n || k.startsWith(prefix)) files.delete(k);
      }
      for (const d of Array.from(dirs)) {
        if (d === n || d.startsWith(prefix)) dirs.delete(d);
      }
    },
  };
  return { fs, files };
}

describe('syncFolderMigration', () => {
  it('detects whether a folder already contains Readest sync files', async () => {
    const { fs } = createMemoryMigrationFs({
      '/old/Readest/devices/dev-a/library.json': '{}',
      '/other/notes.txt': 'unrelated',
    });
    expect(await hasSyncFilesInFolder('/old', fs)).toBe(true);
    expect(await hasSyncFilesInFolder('/other', fs)).toBe(false);
    expect(await hasSyncFilesInFolder('/empty', fs)).toBe(false);
  });

  it('moves sync files and removes the old Readest subfolder', async () => {
    const { fs, files } = createMemoryMigrationFs({
      '/old/Readest/devices/dev-a/library.json': 'lib-a',
      '/old/Readest/blobs/covers/h1.png': 'png',
    });
    const res = await migrateSyncFolderFiles('/old', '/new', 'move', fs);
    expect(res.copiedFiles).toBe(2);
    expect(files.get('/new/Readest/devices/dev-a/library.json')).toBe('lib-a');
    expect(files.get('/new/Readest/blobs/covers/h1.png')).toBe('png');
    expect(files.has('/old/Readest/devices/dev-a/library.json')).toBe(false);
  });

  it('copies sync files while keeping the old folder intact', async () => {
    const { fs, files } = createMemoryMigrationFs({
      '/old/Readest/devices/dev-a/library.json': 'lib-a',
    });
    const res = await migrateSyncFolderFiles('/old', '/new', 'copy', fs);
    expect(res.copiedFiles).toBe(1);
    expect(files.get('/new/Readest/devices/dev-a/library.json')).toBe('lib-a');
    expect(files.get('/old/Readest/devices/dev-a/library.json')).toBe('lib-a');
  });

  it('merges without overwriting existing files at destination', async () => {
    const { fs, files } = createMemoryMigrationFs({
      '/old/Readest/devices/dev-a/library.json': 'lib-a',
      '/old/Readest/blobs/covers/h1.png': 'old-png',
      '/new/Readest/devices/dev-b/library.json': 'lib-b',
      '/new/Readest/blobs/covers/h1.png': 'existing-dest-png',
    });
    const res = await migrateSyncFolderFiles('/old', '/new', 'merge', fs);
    expect(res.copiedFiles).toBe(1);
    expect(files.get('/new/Readest/devices/dev-a/library.json')).toBe('lib-a');
    expect(files.get('/new/Readest/devices/dev-b/library.json')).toBe('lib-b');
    expect(files.get('/new/Readest/blobs/covers/h1.png')).toBe('existing-dest-png');
  });
});
