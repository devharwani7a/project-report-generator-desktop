import React, { useState } from 'react';
import { Check, Copy, Database, FolderOpen, HardDrive, RotateCcw, Save, ShieldCheck, Upload, Download } from 'lucide-react';
import type { BusinessCategory, ReportTemplateRecord } from '../../lib/types';
import { api } from '../api/client';
import { Field, InlineNotice, btnPrimary, btnSecondary, inputCls } from './ui/Controls';

export function TemplateEditorModal({
  template,
  onClose,
  onSaved,
}: {
  template: ReportTemplateRecord;
  onClose: () => void;
  onSaved: (updated: ReportTemplateRecord) => void;
}) {
  const [intro, setIntro] = useState(template.standardIntroParagraph);
  const [tech, setTech] = useState(template.standardTechnicalParagraph);
  const [market, setMarket] = useState(template.standardMarketParagraph);
  const [milestonesText, setMilestonesText] = useState(template.suggestedMilestones.join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const updated = await api.saveTemplate(template.category as BusinessCategory, {
        standardIntroParagraph: intro,
        standardTechnicalParagraph: tech,
        standardMarketParagraph: market,
        suggestedMilestones: milestonesText
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save template.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    setError(null);
    try {
      const reset = await api.resetTemplate(template.category as BusinessCategory);
      onSaved(reset);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset template.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tpl-editor-title"
    >
      <form
        onSubmit={handleSave}
        className="max-h-[90vh] w-full max-w-2xl overflow-auto rounded-md border border-[#C3CEC8] bg-white p-6"
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#DCE3DF] pb-3">
          <div>
            <h2 id="tpl-editor-title" className="font-display text-base font-semibold text-[#111B2B]">
              Customize {template.label} Template
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Saved locally in your SQLite database and applied automatically when creating new {template.shortLabel} reports.
            </p>
          </div>
          {template.isCustomized && (
            <span className="text-[11px] font-medium text-[#1B4332] whitespace-nowrap">Customized</span>
          )}
        </div>

        {error && (
          <div className="mt-3">
            <InlineNotice kind="error" title={error} />
          </div>
        )}

        <div className="mt-4 space-y-4">
          <Field label="Default Overview / Introduction Narrative">
            <textarea
              rows={3}
              className={`${inputCls} leading-relaxed`}
              value={intro}
              onChange={(e) => setIntro(e.target.value)}
            />
          </Field>

          <Field label="Default Technical & Operational Narrative">
            <textarea
              rows={3}
              className={`${inputCls} leading-relaxed`}
              value={tech}
              onChange={(e) => setTech(e.target.value)}
            />
          </Field>

          <Field label="Default Market & Demand Narrative">
            <textarea
              rows={3}
              className={`${inputCls} leading-relaxed`}
              value={market}
              onChange={(e) => setMarket(e.target.value)}
            />
          </Field>

          <Field
            label="Suggested Implementation Milestones (one per line)"
            hint="Used to pre-populate the implementation schedule on new project reports."
          >
            <textarea
              rows={5}
              className={`${inputCls} font-mono text-xs leading-relaxed`}
              value={milestonesText}
              onChange={(e) => setMilestonesText(e.target.value)}
            />
          </Field>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE3DF] pt-4">
          <button
            type="button"
            disabled={busy || !template.isCustomized}
            onClick={() => void handleReset()}
            className={btnSecondary}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset to Default
          </button>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className={btnSecondary}>
              Cancel
            </button>
            <button type="submit" disabled={busy} className={btnPrimary}>
              <Save className="h-3.5 w-3.5" /> {busy ? 'Saving...' : 'Save Template'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function BrandMark() {
  return (
    <svg
      width="28"
      height="28"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="28" height="28" rx="6" fill="#1B4332" />
      <path d="M8 19.5V10.5C8 9.95 8.45 9.5 9 9.5H15L19.5 14V19.5C19.5 20.05 19.05 20.5 18.5 20.5H9C8.45 20.5 8 20.05 8 19.5Z" stroke="#FFFFFF" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M14.5 9.5V14.2H19.5" stroke="#D4AF6A" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M11 16.5H16.5" stroke="#D4AF6A" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M11 13.5H12.5" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

export function LocalStorageNotice({
  dataDir,
  onOpenSettings,
}: {
  dataDir: string;
  onOpenSettings: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#DCE3DF] bg-[#F7FAF8] px-4 py-3 text-xs">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#EAF2EE] text-[#1B4332]">
          <HardDrive className="h-3.5 w-3.5" />
        </span>
        <div className="min-w-0">
          <p className="font-medium text-[#111B2B]">Offline Local SQLite Storage</p>
          <p className="truncate font-mono text-[11px] text-[#64748B]" title={dataDir}>
            {dataDir}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onOpenSettings}
        className="font-semibold text-[#1B4332] hover:underline whitespace-nowrap shrink-0"
      >
        Manage Location
      </button>
    </div>
  );
}

export { Check, Copy, Database, FolderOpen, RotateCcw, ShieldCheck, Upload, Download };
