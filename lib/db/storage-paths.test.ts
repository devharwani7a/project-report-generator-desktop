import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  getPlatformDefaultDataDir,
  readStorageConfig,
  resolveStorageLayout,
  safeChildFilePath,
  validateStorageDirectoryInput,
  writeStorageConfig,
} from './storage-paths';

test('getPlatformDefaultDataDir resolves Windows %LOCALAPPDATA%\\ArthaReport properly', () => {
  const dir = getPlatformDefaultDataDir('win32', { LOCALAPPDATA: 'C:\\Users\\Dev\\AppData\\Local' }, 'C:\\Users\\Dev');
  assert.equal(dir, 'C:\\Users\\Dev\\AppData\\Local\\ArthaReport');
});

test('getPlatformDefaultDataDir respects ARTHAREPORT_DATA_DIR override', () => {
  const dir = getPlatformDefaultDataDir('linux', { ARTHAREPORT_DATA_DIR: '/tmp/custom-artha' }, '/home/dev');
  assert.equal(dir, path.resolve('/tmp/custom-artha'));
});

test('safeChildFilePath prevents directory traversal and nested paths', () => {
  const base = path.resolve('/tmp/artha-uploads');
  assert.equal(safeChildFilePath(base, 'report.pdf'), path.join(base, 'report.pdf'));
  assert.equal(safeChildFilePath(base, '../secret.txt'), null);
  assert.equal(safeChildFilePath(base, 'sub/report.pdf'), null);
  assert.equal(safeChildFilePath(base, '..\\secret.txt'), null);
  assert.equal(safeChildFilePath(base, ''), null);
});

test('validateStorageDirectoryInput rejects empty and relative paths', () => {
  assert.equal(validateStorageDirectoryInput('').ok, false);
  assert.equal(validateStorageDirectoryInput('relative/folder').ok, false);
  const ok = validateStorageDirectoryInput('/tmp/artha-data-test');
  assert.equal(ok.ok, true);
});

test('writeStorageConfig and readStorageConfig round-trip custom path cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'artha-cfg-'));
  try {
    const cfgPath = path.join(tmpDir, 'storage-config.json');
    const customDir = path.join(tmpDir, 'my-reports');
    writeStorageConfig(customDir, cfgPath);
    const loaded = readStorageConfig(cfgPath);
    assert.equal(loaded?.customDataDir, path.resolve(customDir));

    const layout = resolveStorageLayout({
      platform: 'linux',
      env: { XDG_DATA_HOME: tmpDir, ARTHAREPORT_CONFIG_PATH: cfgPath },
      homeDir: tmpDir,
      cwd: tmpDir,
    });
    assert.equal(layout.dataDir, path.resolve(customDir));
    assert.equal(layout.isCustomDir, true);
    assert.equal(layout.dbPath, path.join(path.resolve(customDir), 'arthareport.sqlite'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
