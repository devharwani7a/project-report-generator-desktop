import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const APP_FOLDER_NAME = 'ArthaReport';
export const DB_FILENAME = 'arthareport.sqlite';
export const STORAGE_CONFIG_FILENAME = 'storage-config.json';

export interface StorageLayout {
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  exportsDir: string;
  backupsDir: string;
  defaultDir: string;
  windowsDefaultHint: string;
  isCustomDir: boolean;
  configFilePath: string;
}

export interface StorageConfigFile {
  customDataDir: string | null;
  updatedAt: string;
}

export function getPlatformDefaultDataDir(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  if (env.ARTHAREPORT_DATA_DIR && env.ARTHAREPORT_DATA_DIR.trim()) {
    return path.resolve(env.ARTHAREPORT_DATA_DIR.trim());
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || path.join(homeDir, 'AppData', 'Local');
    return path.win32.join(localAppData, APP_FOLDER_NAME);
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', APP_FOLDER_NAME);
  }
  const xdg = env.XDG_DATA_HOME?.trim() || path.join(homeDir, '.local', 'share');
  return path.join(xdg, APP_FOLDER_NAME);
}

export function getWindowsLocalAppDataExample(env: NodeJS.ProcessEnv = process.env): string {
  const local = env.LOCALAPPDATA?.trim();
  if (local) return path.win32.join(local, APP_FOLDER_NAME);
  return `%LOCALAPPDATA%\\${APP_FOLDER_NAME}`;
}

export function getConfigPointerPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir()
): string {
  if (env.ARTHAREPORT_CONFIG_PATH && env.ARTHAREPORT_CONFIG_PATH.trim()) {
    return path.resolve(env.ARTHAREPORT_CONFIG_PATH.trim());
  }
  return path.join(getPlatformDefaultDataDir(platform, env, homeDir), STORAGE_CONFIG_FILENAME);
}

export function readStorageConfig(configPath: string = getConfigPointerPath()): StorageConfigFile | null {
  try {
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<StorageConfigFile>;
    if (typeof raw?.customDataDir === 'string' && raw.customDataDir.trim()) {
      return {
        customDataDir: path.resolve(raw.customDataDir.trim()),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      };
    }
    return { customDataDir: null, updatedAt: new Date().toISOString() };
  } catch {
    return null;
  }
}

export function writeStorageConfig(
  customDataDir: string | null,
  configPath: string = getConfigPointerPath()
): StorageConfigFile {
  const next: StorageConfigFile = {
    customDataDir: customDataDir ? path.resolve(customDataDir) : null,
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

export function validateStorageDirectoryInput(rawPath: string): { ok: true; resolved: string } | { ok: false; error: string } {
  const trimmed = (rawPath || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Please enter a valid folder path.' };
  }
  if (trimmed.includes('\0')) {
    return { ok: false, error: 'Folder path contains invalid characters.' };
  }
  if (trimmed.length > 260) {
    return { ok: false, error: 'Folder path is too long (maximum 260 characters).' };
  }
  if (!path.isAbsolute(trimmed)) {
    return {
      ok: false,
      error: 'Please enter an absolute folder path (for example, D:\\ArthaReportData or /home/user/ArthaReportData).',
    };
  }
  return { ok: true, resolved: path.resolve(trimmed) };
}

export function safeChildFilePath(baseDir: string, filename: string): string | null {
  if (!filename || typeof filename !== 'string') return null;
  const base = path.basename(filename);
  if (!base || base !== filename || base.includes('..') || base.includes('/') || base.includes('\\') || base.includes('\0')) {
    return null;
  }
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, base);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return resolved;
}

export function resolveStorageLayout(options?: {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  cwd?: string;
}): StorageLayout {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const homeDir = options?.homeDir ?? os.homedir();
  const cwd = options?.cwd ?? process.cwd();

  const platformDefault = getPlatformDefaultDataDir(platform, env, homeDir);
  const configFilePath = getConfigPointerPath(platform, env, homeDir);
  const cfg = readStorageConfig(configFilePath);

  // Preserve existing workspace ./data/arthareport.sqlite when running locally in dev container
  // without an explicit ARTHAREPORT_DATA_DIR override or saved custom path.
  const workspaceLegacyData = path.resolve(cwd, 'data');
  const workspaceLegacyDb = path.resolve(workspaceLegacyData, DB_FILENAME);
  const hasWorkspaceLegacyDb = !env.ARTHAREPORT_DATA_DIR && platform !== 'win32' && fs.existsSync(workspaceLegacyDb);

  const defaultDir = hasWorkspaceLegacyDb ? workspaceLegacyData : platformDefault;
  const dataDir = cfg?.customDataDir ? path.resolve(cfg.customDataDir) : defaultDir;

  return {
    dataDir,
    dbPath: path.resolve(dataDir, DB_FILENAME),
    uploadsDir: path.resolve(dataDir, 'uploads'),
    exportsDir: path.resolve(dataDir, 'exports'),
    backupsDir: path.resolve(dataDir, 'backups'),
    defaultDir,
    windowsDefaultHint: getWindowsLocalAppDataExample(env),
    isCustomDir: Boolean(cfg?.customDataDir && path.resolve(cfg.customDataDir) !== path.resolve(defaultDir)),
    configFilePath,
  };
}
