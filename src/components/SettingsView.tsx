import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Download,
  FileArchive,
  FolderOpen,
  HardDrive,
  RotateCcw,
  Save,
  Upload,
} from 'lucide-react';
import type { AppSettings, CurrencyScale, DepreciationMethod, StorageInfo } from '../../lib/types';
import { api, formatBytes, readFileAsDataUrl } from '../api/client';
import { ConfirmDialog, Field, InlineNotice, Panel, btnPrimary, btnSecondary, inputCls } from './ui/Controls';

export function SettingsView({
  settings,
  onSaved,
  onDataRestored,
}: {
  settings: AppSettings;
  onSaved: (next: AppSettings) => void;
  onDataRestored: () => void;
}) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; msg: string } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<unknown | null>(null);

  // Offline storage management state
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [storagePathInput, setStoragePathInput] = useState('');
  const [copyOnSwitch, setCopyOnSwitch] = useState(true);
  const [storageBusy, setStorageBusy] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const isDesktop = typeof window !== 'undefined' && Boolean(window.arthaDesktop?.isDesktop);

  useEffect(() => {
    void api
      .getStorageInfo()
      .then((info) => {
        setStorage(info);
        setStoragePathInput(info.dataDir);
      })
      .catch(() => {
        // Non-fatal
      });
  }, []);

  const handleCopyPath = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard may be restricted in some preview contexts
    }
  };

  const handleBrowseFolder = async () => {
    if (!window.arthaDesktop?.selectFolder) return;
    const picked = await window.arthaDesktop.selectFolder(storage?.dataDir);
    if (picked) {
      setStoragePathInput(picked);
    }
  };

  const handleOpenFolder = async (folderPath: string) => {
    if (!window.arthaDesktop?.openPath) return;
    await window.arthaDesktop.openPath(folderPath);
  };

  const handleApplyStorageDir = async (e: React.FormEvent) => {
    e.preventDefault();
    setStorageBusy(true);
    setNotice(null);
    try {
      const updated = await api.switchStorageDir({
        dataDir: storagePathInput.trim(),
        copyExisting: copyOnSwitch,
      });
      setStorage(updated);
      setStoragePathInput(updated.dataDir);
      onDataRestored();
      setNotice({ kind: 'ok', msg: `Local storage updated to ${updated.dataDir}` });
    } catch (err) {
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Unable to switch storage directory.' });
    } finally {
      setStorageBusy(false);
    }
  };

  const handleResetStorageDir = async () => {
    setStorageBusy(true);
    setNotice(null);
    try {
      const updated = await api.switchStorageDir({
        resetToDefault: true,
        copyExisting: copyOnSwitch,
      });
      setStorage(updated);
      setStoragePathInput(updated.dataDir);
      onDataRestored();
      setNotice({ kind: 'ok', msg: `Storage reset to default location: ${updated.dataDir}` });
    } catch (err) {
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Unable to reset storage directory.' });
    } finally {
      setStorageBusy(false);
    }
  };

  const handleCreateSnapshot = async () => {
    setStorageBusy(true);
    setNotice(null);
    try {
      const res = await api.createLocalSnapshot();
      setStorage(res.storage);
      setNotice({
        kind: 'ok',
        msg: `Saved local SQLite snapshot ${res.backup.fileName} (${formatBytes(res.backup.sizeBytes)}).`,
      });
    } catch (err) {
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Snapshot creation failed.' });
    } finally {
      setStorageBusy(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const saved = await api.saveSettings(form);
      setForm(saved);
      onSaved(saved);
      setNotice({ kind: 'ok', msg: 'Settings saved to local database.' });
    } catch (err) {
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const updated = await api.uploadLogo(file.name, dataUrl);
      setForm(updated);
      onSaved(updated);
      setNotice({ kind: 'ok', msg: 'Firm logo uploaded.' });
    } catch (err) {
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Logo upload failed.' });
    } finally {
      e.target.value = '';
    }
  };

  const handleRestorePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed?.app !== 'ArthaReport' || parsed?.version !== 1) {
        throw new Error('Selected file is not a valid ArthaReport backup bundle.');
      }
      setPendingRestore(parsed);
    } catch (err) {
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Invalid backup file.' });
    } finally {
      e.target.value = '';
    }
  };

  const confirmRestore = async () => {
    if (!pendingRestore) return;
    try {
      const res = await api.restoreBackup(pendingRestore);
      setPendingRestore(null);
      setNotice({
        kind: 'ok',
        msg: `Restored ${res.restored.businesses} business(es), ${res.restored.projects} report(s), and ${res.restored.files} file(s).`,
      });
      const refreshed = await api.getStorageInfo();
      setStorage(refreshed);
      onDataRestored();
    } catch (err) {
      setPendingRestore(null);
      setNotice({ kind: 'error', msg: err instanceof Error ? err.message : 'Restore failed.' });
    }
  };

  const storageRows = storage
    ? [
        { key: 'db', label: 'SQLite Database', path: storage.dbPath, meta: formatBytes(storage.dbSizeBytes) },
        {
          key: 'exports',
          label: 'Exported Reports Folder',
          path: storage.exportsDir,
          meta: `${storage.exportsCount} file(s) · ${formatBytes(storage.exportsSizeBytes)}`,
        },
        {
          key: 'uploads',
          label: 'Supporting Documents',
          path: storage.uploadsDir,
          meta: `${storage.uploadsCount} file(s) · ${formatBytes(storage.uploadsSizeBytes)}`,
        },
        {
          key: 'backups',
          label: 'Local Backups Folder',
          path: storage.backupsDir,
          meta: `${storage.backupsCount} file(s) · ${formatBytes(storage.backupsSizeBytes)}`,
        },
      ]
    : [];

  return (
    <div className="space-y-5">
      {notice && <InlineNotice kind={notice.kind === 'ok' ? 'ok' : 'error'} title={notice.msg} />}

      {/* Local Offline Storage & File Location */}
      <Panel
        title="Local Storage & SQLite Database Location"
        description="All projects, customized report templates, supporting documents, and generated export history are stored offline on your computer."
        actions={
          storage && (
            <span className="font-mono text-xs text-[#64748B]">
              Total used: {formatBytes(storage.totalSizeBytes)}
            </span>
          )
        }
      >
        {storage ? (
          <div className="space-y-5">
            <div className="divide-y divide-[#DCE3DF] rounded-md border border-[#DCE3DF] bg-[#F7FAF8]">
              {storageRows.map((row) => (
                <div key={row.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[#111B2B]">{row.label}</span>
                      <span aria-hidden="true" className="text-[#94A3B8]">·</span>
                      <span className="font-mono text-[11px] text-[#64748B]">{row.meta}</span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-[#334155]" title={row.path}>
                      {row.path}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyPath(row.path, row.key)}
                      className="inline-flex items-center gap-1 rounded border border-[#C3CEC8] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#111B2B] hover:bg-[#EAF2EE]"
                      aria-label={`Copy ${row.label} path`}
                    >
                      {copiedKey === row.key ? (
                        <>
                          <Check className="h-3 w-3 text-[#15803D]" /> Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" /> Copy
                        </>
                      )}
                    </button>
                    {isDesktop && row.key !== 'db' && (
                      <button
                        type="button"
                        onClick={() => void handleOpenFolder(row.path)}
                        className="inline-flex items-center gap-1 rounded border border-[#C3CEC8] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#111B2B] hover:bg-[#EAF2EE]"
                      >
                        <FolderOpen className="h-3 w-3" /> Open
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleApplyStorageDir} className="space-y-3 border-t border-[#DCE3DF] pt-4">
              <div className="space-y-1.5">
                <label htmlFor="storage-dir-input" className="block text-xs font-medium text-[#334155]">
                  Select Storage Directory
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="storage-dir-input"
                    className={`${inputCls} min-w-[260px] flex-1 font-mono text-xs`}
                    value={storagePathInput}
                    onChange={(e) => setStoragePathInput(e.target.value)}
                    placeholder={storage.defaultDir}
                  />
                  {isDesktop && (
                    <button type="button" onClick={() => void handleBrowseFolder()} className={btnSecondary}>
                      <FolderOpen className="h-3.5 w-3.5" /> Browse Folder
                    </button>
                  )}
                  <button type="submit" disabled={storageBusy} className={btnPrimary}>
                    <HardDrive className="h-3.5 w-3.5" /> Apply Folder
                  </button>
                  {storage.isCustomDir && (
                    <button
                      type="button"
                      disabled={storageBusy}
                      onClick={() => void handleResetStorageDir()}
                      className={btnSecondary}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Reset Default
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-[#64748B]">
                  On Windows desktop builds, the default directory is {storage.windowsDefaultHint}.
                </p>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#334155]">
                <input
                  type="checkbox"
                  checked={copyOnSwitch}
                  onChange={(e) => setCopyOnSwitch(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#1B4332]"
                />
                Copy existing SQLite database, uploads, exports, and backups to the new folder when switching
              </label>

              {isDesktop && (
                <div>
                  <button
                    type="button"
                    onClick={() => void handleOpenFolder(storage.dataDir)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B4332] hover:underline"
                  >
                    <FolderOpen className="h-3.5 w-3.5" /> Open Active Data Folder in Explorer
                  </button>
                </div>
              )}
            </form>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[#64748B]">
            <Database className="h-4 w-4 animate-pulse" /> Loading storage details...
          </div>
        )}
      </Panel>

      <form onSubmit={handleSave} className="space-y-5">
        <Panel title="Consultant / Firm Profile" description="Printed on PDF, Word, and HTML cover pages, headers, and signature block. No CA seal or UDIN is applied automatically.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Firm / Practice Name">
              <input className={inputCls} value={form.firmName} onChange={(e) => setForm({ ...form, firmName: e.target.value })} />
            </Field>
            <Field label="Preparing Professional / Consultant Name">
              <input className={inputCls} value={form.consultantName} onChange={(e) => setForm({ ...form, consultantName: e.target.value })} />
            </Field>
            <Field label="Professional Registration Details (optional)">
              <input className={inputCls} value={form.registrationDetails} onChange={(e) => setForm({ ...form, registrationDetails: e.target.value })} placeholder="e.g., FRN / Membership (only if desired)" />
            </Field>
            <Field label="Phone">
              <input className={inputCls} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="Email">
              <input type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
            <Field label="Address">
              <input className={inputCls} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-[#DCE3DF] pt-4">
            {form.logoFilename && (
              <img
                src={`/api/uploads/${encodeURIComponent(form.logoFilename)}`}
                alt="Uploaded Firm Logo"
                referrerPolicy="no-referrer"
                className="h-12 w-auto rounded border border-[#DCE3DF] bg-white p-1 object-contain"
              />
            )}
            <label className={`${btnSecondary} cursor-pointer`}>
              <Upload className="h-3.5 w-3.5" /> Upload Logo (PNG / JPG)
              <input type="file" className="hidden" accept=".png,.jpg,.jpeg" onChange={handleLogoUpload} />
            </label>
            {form.logoFilename && (
              <button
                type="button"
                onClick={() => setForm({ ...form, logoFilename: null })}
                className="text-xs text-[#B91C1C] hover:underline"
              >
                Remove Logo
              </button>
            )}
          </div>
        </Panel>

        <Panel title="Report & Calculation Defaults" description="Stored values are always exact INR; display scaling rounds figures solely for presentation.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
            <Field label="Default Currency Display">
              <select
                className={inputCls}
                value={form.defaultCurrencyScale}
                onChange={(e) => setForm({ ...form, defaultCurrencyScale: e.target.value as CurrencyScale })}
              >
                <option value="RUPEES">Exact Rupees (₹1,25,00,000)</option>
                <option value="THOUSANDS">₹ in Thousands</option>
                <option value="LAKHS">₹ in Lakhs</option>
                <option value="CRORES">₹ in Crores</option>
              </select>
            </Field>
            <Field label="Default Projection Years">
              <input
                type="number"
                min={1}
                max={10}
                className={inputCls}
                value={form.defaultProjectionYears}
                onChange={(e) => setForm({ ...form, defaultProjectionYears: Number(e.target.value) || 5 })}
              />
            </Field>
            <Field label="Default First Financial Year">
              <input
                type="number"
                min={2000}
                max={2100}
                className={inputCls}
                value={form.defaultFirstFinancialYear}
                onChange={(e) => setForm({ ...form, defaultFirstFinancialYear: Number(e.target.value) || 2026 })}
              />
            </Field>
            <Field label="Default Depreciation Method">
              <select
                className={inputCls}
                value={form.defaultDepreciationMethod}
                onChange={(e) => setForm({ ...form, defaultDepreciationMethod: e.target.value as DepreciationMethod })}
              >
                <option value="WDV">Written Down Value (WDV)</option>
                <option value="SLM">Straight Line Method (SLM)</option>
              </select>
            </Field>
            <Field label="Cover Page Subtitle" className="md:col-span-2">
              <input className={inputCls} value={form.coverSubtitle} onChange={(e) => setForm({ ...form, coverSubtitle: e.target.value })} />
            </Field>
            <Field label="Report Footer Text" className="md:col-span-2">
              <input className={inputCls} value={form.footerText} onChange={(e) => setForm({ ...form, footerText: e.target.value })} />
            </Field>
            <Field label="Basis of Preparation & Disclaimer Wording" className="md:col-span-4">
              <textarea
                rows={3}
                className={inputCls}
                value={form.disclaimerText}
                onChange={(e) => setForm({ ...form, disclaimerText: e.target.value })}
              />
            </Field>
          </div>
          <div className="mt-5 flex justify-end">
            <button type="submit" disabled={saving} className={btnPrimary}>
              <Save className="h-3.5 w-3.5" /> {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </Panel>
      </form>

      <Panel
        title="Local Backup & Restore"
        description="Save a timestamped SQLite snapshot to your local backups folder, or export/restore a portable JSON archive containing all businesses, reports, templates, and uploaded files."
      >
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" disabled={storageBusy} onClick={() => void handleCreateSnapshot()} className={btnPrimary}>
            <FileArchive className="h-3.5 w-3.5" /> Save SQLite Snapshot
          </button>
          <a href="/api/backup" download className={btnSecondary}>
            <Download className="h-3.5 w-3.5" /> Export JSON Archive
          </a>
          <label className={`${btnSecondary} cursor-pointer`}>
            <Upload className="h-3.5 w-3.5" /> Restore from Archive
            <input type="file" className="hidden" accept=".json" onChange={handleRestorePick} />
          </label>
        </div>

        {storage && storage.recentBackups.length > 0 && (
          <div className="mt-4 border-t border-[#DCE3DF] pt-3">
            <p className="mb-2 text-xs font-medium text-[#475569]">Recent Local Snapshots</p>
            <ul className="divide-y divide-[#DCE3DF] text-xs">
              {storage.recentBackups.map((bk) => (
                <li key={bk.fileName} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <span className="truncate font-mono text-[11px] text-[#111B2B]">{bk.fileName}</span>
                    <span className="ml-2 text-[11px] text-[#64748B]">
                      {formatBytes(bk.sizeBytes)} · {new Date(bk.updatedAt).toLocaleString()}
                    </span>
                  </div>
                  <a
                    href={`/api/storage/backups/${encodeURIComponent(bk.fileName)}`}
                    download
                    className="font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                  >
                    Download
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        <p className="mt-3 text-xs text-[#64748B]">
          A safety snapshot of the existing database is automatically written to your local backups folder before any restore runs.
        </p>
      </Panel>

      <ConfirmDialog
        open={pendingRestore !== null}
        title="Confirm Database Restore"
        message="Restoring a backup replaces all current businesses, project reports, settings, and uploaded files in the local database. Continue?"
        confirmLabel="Restore Backup"
        onConfirm={() => void confirmRestore()}
        onCancel={() => setPendingRestore(null)}
      />
    </div>
  );
}
