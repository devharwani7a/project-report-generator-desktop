// Local-first SQLite database via Node.js built-in node:sqlite (DatabaseSync).
// Zero cloud dependencies, WAL mode, parameterized prepared statements, and explicit transactions.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AppSettings,
  AuditLogEntry,
  BusinessCategory,
  BusinessProfile,
  GeneratedReportFormat,
  GeneratedReportRecord,
  ProjectReportData,
  ReportTemplateRecord,
  StorageInfo,
  SupportingDocument,
} from '../types';
import { ALL_BUSINESS_CATEGORIES, createBlankProjectReport, SECTOR_TEMPLATES } from '../templates/sectors';
import {
  resolveStorageLayout,
  safeChildFilePath,
  validateStorageDirectoryInput,
  writeStorageConfig,
  type StorageLayout,
} from './storage-paths';

let activeLayout: StorageLayout = resolveStorageLayout();
export let DATA_DIR = activeLayout.dataDir;
export let UPLOADS_DIR = activeLayout.uploadsDir;
export let EXPORTS_DIR = activeLayout.exportsDir;
export let BACKUPS_DIR = activeLayout.backupsDir;
export let DB_PATH = activeLayout.dbPath;

function syncExportedPaths(layout: StorageLayout): void {
  activeLayout = layout;
  DATA_DIR = layout.dataDir;
  UPLOADS_DIR = layout.uploadsDir;
  EXPORTS_DIR = layout.exportsDir;
  BACKUPS_DIR = layout.backupsDir;
  DB_PATH = layout.dbPath;
}

export function getStorageLayout(): StorageLayout {
  return activeLayout;
}

export const DEFAULT_SETTINGS: AppSettings = {
  consultantName: '',
  firmName: '',
  address: '',
  phone: '',
  email: '',
  registrationDetails: '',
  logoFilename: null,
  defaultProjectionYears: 5,
  defaultCurrencyScale: 'LAKHS',
  defaultDepreciationMethod: 'WDV',
  defaultReportFormat: 'PDF',
  defaultFirstFinancialYear: 2026,
  coverSubtitle: 'Bank Loan Project Report',
  footerText: 'Prepared strictly from applicant-supplied information and assumptions.',
  disclaimerText:
    'This Project Report has been compiled solely on the basis of information, data, and financial assumptions provided by the applicant. Actual and provisional figures are clearly distinguished from projected estimates. Projections are not audited, certified, bank-approved, or guaranteed to receive financing.',
};

let dbInstance: DatabaseSync | null = null;

function ensureDirs(layout: StorageLayout = activeLayout): void {
  fs.mkdirSync(layout.dataDir, { recursive: true });
  fs.mkdirSync(layout.uploadsDir, { recursive: true });
  fs.mkdirSync(layout.exportsDir, { recursive: true });
  fs.mkdirSync(layout.backupsDir, { recursive: true });
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  syncExportedPaths(resolveStorageLayout());
  ensureDirs(activeLayout);
  const db = new DatabaseSync(activeLayout.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS user_profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS businesses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      constitution TEXT NOT NULL,
      category TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_reports (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL,
      first_projection_year INTEGER NOT NULL,
      projection_years INTEGER NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (business_id) REFERENCES businesses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS supporting_documents (
      id TEXT PRIMARY KEY,
      project_report_id TEXT NOT NULL,
      file_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      doc_category TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_report_id) REFERENCES project_reports(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      project_report_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      field_name TEXT NOT NULL,
      old_value TEXT NOT NULL,
      new_value TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_report_id) REFERENCES project_reports(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS report_templates (
      category TEXT PRIMARY KEY,
      standard_intro TEXT NOT NULL,
      standard_technical TEXT NOT NULL,
      standard_market TEXT NOT NULL,
      suggested_milestones TEXT NOT NULL,
      is_customized INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS generated_reports (
      id TEXT PRIMARY KEY,
      project_report_id TEXT NOT NULL,
      project_title TEXT NOT NULL,
      business_name TEXT NOT NULL,
      format TEXT NOT NULL,
      file_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      theme_id TEXT NOT NULL DEFAULT 'green',
      created_at TEXT NOT NULL,
      FOREIGN KEY (project_report_id) REFERENCES project_reports(id) ON DELETE CASCADE
    );
  `);

  const existingProfile = db.prepare('SELECT id FROM user_profile WHERE id = 1').get();
  if (!existingProfile) {
    const now = new Date().toISOString();
    db.prepare('INSERT INTO user_profile (id, data, updated_at) VALUES (1, ?, ?)').run(
      JSON.stringify(DEFAULT_SETTINGS),
      now
    );
  }

  // Seed default report templates in SQLite if missing so templates are stored 100% locally
  const seedTpl = db.prepare(
    'INSERT OR IGNORE INTO report_templates (category, standard_intro, standard_technical, standard_market, suggested_milestones, is_customized, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
  );
  const seedNow = new Date().toISOString();
  for (const tpl of ALL_BUSINESS_CATEGORIES) {
    seedTpl.run(
      tpl.category,
      tpl.standardIntroParagraph,
      tpl.standardTechnicalParagraph,
      tpl.standardMarketParagraph,
      JSON.stringify(tpl.suggestedMilestones),
      seedNow
    );
  }

  dbInstance = db;
  return db;
}

export function safeUploadPath(filename: string): string | null {
  return safeChildFilePath(activeLayout.uploadsDir, filename);
}

export function safeExportPath(filename: string): string | null {
  return safeChildFilePath(activeLayout.exportsDir, filename);
}

export function safeBackupPath(filename: string): string | null {
  return safeChildFilePath(activeLayout.backupsDir, filename);
}

export function getSettings(): AppSettings {
  const db = getDb();
  const row = db.prepare('SELECT data FROM user_profile WHERE id = 1').get() as { data: string } | undefined;
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(row.data) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): AppSettings {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO user_profile (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
  ).run(JSON.stringify(settings), now);
  return settings;
}

export function listBusinesses(): BusinessProfile[] {
  const db = getDb();
  const rows = db.prepare('SELECT data, created_at, updated_at FROM businesses ORDER BY updated_at DESC').all() as Array<{
    data: string;
    created_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({ ...JSON.parse(r.data), createdAt: r.created_at, updatedAt: r.updated_at }));
}

export function getBusiness(id: string): BusinessProfile | null {
  const db = getDb();
  const row = db.prepare('SELECT data, created_at, updated_at FROM businesses WHERE id = ?').get(id) as
    | { data: string; created_at: string; updated_at: string }
    | undefined;
  if (!row) return null;
  return { ...JSON.parse(row.data), createdAt: row.created_at, updatedAt: row.updated_at };
}

export function createBusiness(input: Omit<BusinessProfile, 'id' | 'createdAt' | 'updatedAt'>): BusinessProfile {
  const db = getDb();
  const id = `biz_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const biz: BusinessProfile = { ...input, id, createdAt: now, updatedAt: now };
  db.prepare(
    'INSERT INTO businesses (id, name, constitution, category, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, biz.name, biz.constitution, biz.category, JSON.stringify(biz), now, now);
  return biz;
}

export function updateBusiness(id: string, patch: Partial<BusinessProfile>): BusinessProfile | null {
  const existing = getBusiness(id);
  if (!existing) return null;
  const now = new Date().toISOString();
  const updated: BusinessProfile = { ...existing, ...patch, id, updatedAt: now };
  const db = getDb();
  db.prepare(
    'UPDATE businesses SET name = ?, constitution = ?, category = ?, data = ?, updated_at = ? WHERE id = ?'
  ).run(updated.name, updated.constitution, updated.category, JSON.stringify(updated), now, id);
  return updated;
}

export function deleteBusiness(id: string): boolean {
  const db = getDb();
  const info = db.prepare('DELETE FROM businesses WHERE id = ?').run(id);
  return info.changes > 0;
}

export interface ProjectSummary {
  id: string;
  businessId: string;
  businessName: string;
  title: string;
  category: string;
  constitution: string;
  status: string;
  firstProjectionYear: number;
  projectionYears: number;
  projectLocation: string;
  createdAt: string;
  updatedAt: string;
}

export function listProjects(): ProjectSummary[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, business_id, title, category, status, first_projection_year, projection_years, data, created_at, updated_at FROM project_reports ORDER BY updated_at DESC')
    .all() as Array<{
    id: string;
    business_id: string;
    title: string;
    category: string;
    status: string;
    first_projection_year: number;
    projection_years: number;
    data: string;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => {
    const parsed = JSON.parse(r.data) as ProjectReportData;
    return {
      id: r.id,
      businessId: r.business_id,
      businessName: parsed.business?.name || '',
      title: r.title,
      category: r.category,
      constitution: parsed.constitution,
      status: r.status,
      firstProjectionYear: r.first_projection_year,
      projectionYears: r.projection_years,
      projectLocation: parsed.projectLocation || '',
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
}

export function getProject(id: string): ProjectReportData | null {
  const db = getDb();
  const row = db
    .prepare('SELECT data, created_at, updated_at FROM project_reports WHERE id = ?')
    .get(id) as { data: string; created_at: string; updated_at: string } | undefined;
  if (!row) return null;
  const project = JSON.parse(row.data) as ProjectReportData;
  const docs = db
    .prepare('SELECT id, file_name, stored_name, file_type, doc_category, file_size, created_at FROM supporting_documents WHERE project_report_id = ? ORDER BY created_at DESC')
    .all(id) as Array<{
    id: string;
    file_name: string;
    stored_name: string;
    file_type: string;
    doc_category: string;
    file_size: number;
    created_at: string;
  }>;
  project.documents = docs.map((d) => ({
    id: d.id,
    fileName: d.file_name,
    storedName: d.stored_name,
    fileType: d.file_type,
    docCategory: d.doc_category,
    fileSize: d.file_size,
    createdAt: d.created_at,
  }));
  project.createdAt = row.created_at;
  project.updatedAt = row.updated_at;
  return project;
}

export function createProject(params: {
  businessId?: string;
  title: string;
  businessName: string;
  category: ProjectReportData['businessCategory'];
  constitution: ProjectReportData['constitution'];
  proposalNatures: ProjectReportData['proposalNatures'];
  projectLocation: string;
  firstProjectionYear: number;
  projectionYears: number;
}): ProjectReportData {
  const db = getDb();
  const settings = getSettings();
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    let business = params.businessId ? getBusiness(params.businessId) : null;
    if (!business) {
      const newBizId = `biz_${crypto.randomUUID()}`;
      business = {
        id: newBizId,
        name: params.businessName,
        tradeName: '',
        constitution: params.constitution,
        category: params.category,
        registeredAddress: params.projectLocation,
        premisesAddress: params.projectLocation,
        district: '',
        state: '',
        pinCode: '',
        phone: '',
        email: '',
        pan: '',
        gstin: '',
        udyamNumber: '',
        establishmentDate: '',
        natureOfActivity: '',
        nicCode: '',
        website: '',
        locations: [],
        promoters: [],
        createdAt: now,
        updatedAt: now,
      };
      db.prepare(
        'INSERT INTO businesses (id, name, constitution, category, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(business.id, business.name, business.constitution, business.category, JSON.stringify(business), now, now);
    }

    const projectId = `prj_${crypto.randomUUID()}`;
    const project = createBlankProjectReport({
      id: projectId,
      businessId: business.id,
      title: params.title,
      businessName: business.name,
      category: params.category,
      constitution: params.constitution,
      proposalNatures: params.proposalNatures,
      projectLocation: params.projectLocation,
      firstProjectionYear: params.firstProjectionYear,
      projectionYears: params.projectionYears,
      defaultDepreciationMethod: settings.defaultDepreciationMethod,
    });
    project.business = { ...business, constitution: params.constitution, category: params.category };

    // Apply any user-customized SQLite template narratives/milestones
    const tplRow = db
      .prepare('SELECT standard_intro, standard_technical, standard_market, suggested_milestones, is_customized FROM report_templates WHERE category = ?')
      .get(params.category) as
      | { standard_intro: string; standard_technical: string; standard_market: string; suggested_milestones: string; is_customized: number }
      | undefined;
    if (tplRow && tplRow.is_customized === 1) {
      project.narratives = project.narratives.map((ch) => {
        if (ch.sectionKey === 'business_overview' || ch.sectionKey === 'executive_summary') {
          return { ...ch, content: tplRow.standard_intro || ch.content };
        }
        if (ch.sectionKey === 'technical_process' || ch.sectionKey === 'technical_operational') {
          return { ...ch, content: tplRow.standard_technical || ch.content };
        }
        if (ch.sectionKey === 'market_demand') {
          return { ...ch, content: tplRow.standard_market || ch.content };
        }
        return ch;
      });
      try {
        const ms = JSON.parse(tplRow.suggested_milestones) as string[];
        if (Array.isArray(ms) && ms.length > 0 && project.technical.implementationMilestones) {
          project.technical.implementationMilestones = ms.map((m, idx) => ({
            id: `ms_${idx + 1}`,
            milestone: m,
            targetDate: '',
            status: 'PENDING',
            remarks: '',
          }));
        }
      } catch {
        // Keep default milestones if JSON invalid
      }
    }

    project.createdAt = now;
    project.updatedAt = now;

    db.prepare(
      'INSERT INTO project_reports (id, business_id, title, category, status, first_projection_year, projection_years, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      project.id,
      business.id,
      project.title,
      project.businessCategory,
      project.status,
      project.firstProjectionYear,
      project.projectionYears,
      JSON.stringify(project),
      now,
      now
    );

    db.exec('COMMIT');
    return project;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function saveProject(id: string, nextData: ProjectReportData): ProjectReportData | null {
  const db = getDb();
  const existing = getProject(id);
  if (!existing) return null;
  const now = new Date().toISOString();

  const updated: ProjectReportData = {
    ...nextData,
    id,
    businessId: existing.businessId,
    business: { ...nextData.business, id: existing.businessId },
    updatedAt: now,
    createdAt: existing.createdAt,
  };

  db.exec('BEGIN');
  try {
    db.prepare(
      'UPDATE project_reports SET title = ?, category = ?, status = ?, first_projection_year = ?, projection_years = ?, data = ?, updated_at = ? WHERE id = ?'
    ).run(
      updated.title,
      updated.businessCategory,
      updated.status,
      updated.firstProjectionYear,
      updated.projectionYears,
      JSON.stringify(updated),
      now,
      id
    );

    // Sync business profile record cleanly
    db.prepare(
      'UPDATE businesses SET name = ?, constitution = ?, category = ?, data = ?, updated_at = ? WHERE id = ?'
    ).run(
      updated.business.name,
      updated.business.constitution,
      updated.business.category,
      JSON.stringify({ ...updated.business, updatedAt: now }),
      now,
      existing.businessId
    );

    // Record audit logs for material overrides changes
    const oldOverrides = JSON.stringify(existing.assumptions?.manualBalanceSheetOverrides || {});
    const newOverrides = JSON.stringify(updated.assumptions?.manualBalanceSheetOverrides || {});
    if (oldOverrides !== newOverrides) {
      db.prepare(
        'INSERT INTO audit_logs (id, project_report_id, entity_type, entity_id, field_name, old_value, new_value, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(`aud_${crypto.randomUUID()}`, id, 'BALANCE_SHEET', id, 'manualBalanceSheetOverrides', oldOverrides, newOverrides, 'User updated Balance Sheet override', now);
    }

    const oldAdj = JSON.stringify(existing.assumptions?.manualAdjustmentByYear || []);
    const newAdj = JSON.stringify(updated.assumptions?.manualAdjustmentByYear || []);
    if (oldAdj !== newAdj) {
      db.prepare(
        'INSERT INTO audit_logs (id, project_report_id, entity_type, entity_id, field_name, old_value, new_value, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(`aud_${crypto.randomUUID()}`, id, 'BALANCE_SHEET', id, 'manualAdjustmentByYear', oldAdj, newAdj, (updated.assumptions?.manualAdjustmentNotesByYear || []).filter(Boolean).join('; '), now);
    }

    const oldRevOv = JSON.stringify(existing.assumptions?.revenueOverrides || []);
    const newRevOv = JSON.stringify(updated.assumptions?.revenueOverrides || []);
    if (oldRevOv !== newRevOv) {
      db.prepare(
        'INSERT INTO audit_logs (id, project_report_id, entity_type, entity_id, field_name, old_value, new_value, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(`aud_${crypto.randomUUID()}`, id, 'ASSUMPTIONS', id, 'revenueOverrides', oldRevOv, newRevOv, 'User updated revenue override', now);
    }

    db.exec('COMMIT');
    return updated;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteProject(id: string): boolean {
  const db = getDb();
  const docs = db
    .prepare('SELECT stored_name FROM supporting_documents WHERE project_report_id = ?')
    .all(id) as Array<{ stored_name: string }>;
  const exportsList = db
    .prepare('SELECT stored_name FROM generated_reports WHERE project_report_id = ?')
    .all(id) as Array<{ stored_name: string }>;
  const info = db.prepare('DELETE FROM project_reports WHERE id = ?').run(id);
  if (info.changes > 0) {
    for (const d of docs) {
      const p = safeUploadPath(d.stored_name);
      if (p && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch { /* ignore */ }
      }
    }
    for (const ex of exportsList) {
      const p = safeExportPath(ex.stored_name);
      if (p && fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch { /* ignore */ }
      }
    }
    return true;
  }
  return false;
}

export function duplicateProject(id: string): ProjectReportData | null {
  const src = getProject(id);
  if (!src) return null;
  const db = getDb();
  const now = new Date().toISOString();
  const newId = `prj_${crypto.randomUUID()}`;
  const copy: ProjectReportData = {
    ...src,
    id: newId,
    title: `${src.title} (Copy)`,
    status: 'DRAFT',
    documents: [],
    createdAt: now,
    updatedAt: now,
  };
  db.prepare(
    'INSERT INTO project_reports (id, business_id, title, category, status, first_projection_year, projection_years, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    copy.id,
    copy.businessId,
    copy.title,
    copy.businessCategory,
    copy.status,
    copy.firstProjectionYear,
    copy.projectionYears,
    JSON.stringify(copy),
    now,
    now
  );
  return copy;
}

export function addSupportingDocument(params: {
  projectReportId: string;
  fileName: string;
  storedName: string;
  fileType: string;
  docCategory: string;
  fileSize: number;
}): SupportingDocument {
  const db = getDb();
  const id = `doc_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO supporting_documents (id, project_report_id, file_name, stored_name, file_type, doc_category, file_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, params.projectReportId, params.fileName, params.storedName, params.fileType, params.docCategory, params.fileSize, now);
  return {
    id,
    fileName: params.fileName,
    storedName: params.storedName,
    fileType: params.fileType,
    docCategory: params.docCategory,
    fileSize: params.fileSize,
    createdAt: now,
  };
}

export function deleteSupportingDocument(projectReportId: string, docId: string): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT stored_name FROM supporting_documents WHERE id = ? AND project_report_id = ?')
    .get(docId, projectReportId) as { stored_name: string } | undefined;
  if (!row) return false;
  db.prepare('DELETE FROM supporting_documents WHERE id = ? AND project_report_id = ?').run(docId, projectReportId);
  const p = safeUploadPath(row.stored_name);
  if (p && fs.existsSync(p)) {
    try { fs.unlinkSync(p); } catch { /* ignore */ }
  }
  return true;
}

export function getAuditLogs(projectReportId: string): AuditLogEntry[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, project_report_id, entity_type, entity_id, field_name, old_value, new_value, reason, updated_at FROM audit_logs WHERE project_report_id = ? ORDER BY updated_at DESC LIMIT 200')
    .all(projectReportId) as Array<{
    id: string;
    project_report_id: string;
    entity_type: string;
    entity_id: string;
    field_name: string;
    old_value: string;
    new_value: string;
    reason: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    projectReportId: r.project_report_id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    fieldName: r.field_name,
    oldValue: r.old_value,
    newValue: r.new_value,
    reason: r.reason,
    updatedAt: r.updated_at,
  }));
}

export function getDashboardStats() {
  const db = getDb();
  const totalBusinesses = (db.prepare('SELECT COUNT(*) as c FROM businesses').get() as { c: number }).c;
  const totalProjects = (db.prepare('SELECT COUNT(*) as c FROM project_reports').get() as { c: number }).c;
  const draftReports = (db.prepare("SELECT COUNT(*) as c FROM project_reports WHERE status = 'DRAFT'").get() as { c: number }).c;
  const completedReports = (db.prepare("SELECT COUNT(*) as c FROM project_reports WHERE status = 'COMPLETED'").get() as { c: number }).c;
  const inReviewReports = (db.prepare("SELECT COUNT(*) as c FROM project_reports WHERE status = 'IN_REVIEW'").get() as { c: number }).c;
  const totalExports = (db.prepare('SELECT COUNT(*) as c FROM generated_reports').get() as { c: number }).c;
  const recentReports = listProjects().slice(0, 8);
  const recentExports = listGeneratedReports().slice(0, 6);
  return {
    totalBusinesses,
    totalProjects,
    draftReports,
    inReviewReports,
    completedReports,
    totalExports,
    recentReports,
    recentExports,
    dataDir: activeLayout.dataDir,
    dbPath: activeLayout.dbPath,
  };
}

// ============================================================
// Report Templates (stored offline in SQLite)
// ============================================================

export function listReportTemplates(): ReportTemplateRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT category, standard_intro, standard_technical, standard_market, suggested_milestones, is_customized, updated_at FROM report_templates')
    .all() as Array<{
    category: BusinessCategory;
    standard_intro: string;
    standard_technical: string;
    standard_market: string;
    suggested_milestones: string;
    is_customized: number;
    updated_at: string;
  }>;
  const byCat = new Map(rows.map((r) => [r.category, r]));

  return ALL_BUSINESS_CATEGORIES.map((tpl) => {
    const row = byCat.get(tpl.category);
    let milestones = tpl.suggestedMilestones;
    if (row?.suggested_milestones) {
      try {
        const parsed = JSON.parse(row.suggested_milestones);
        if (Array.isArray(parsed)) milestones = parsed.map((m) => String(m));
      } catch {
        // Fallback to default
      }
    }
    return {
      category: tpl.category,
      label: tpl.label,
      shortLabel: tpl.shortLabel,
      summary: tpl.summary,
      standardIntroParagraph: row?.standard_intro ?? tpl.standardIntroParagraph,
      standardTechnicalParagraph: row?.standard_technical ?? tpl.standardTechnicalParagraph,
      standardMarketParagraph: row?.standard_market ?? tpl.standardMarketParagraph,
      suggestedMilestones: milestones,
      isCustomized: row?.is_customized === 1,
      updatedAt: row?.updated_at ?? null,
    };
  });
}

export function saveReportTemplate(
  category: BusinessCategory,
  patch: {
    standardIntroParagraph: string;
    standardTechnicalParagraph: string;
    standardMarketParagraph: string;
    suggestedMilestones: string[];
  }
): ReportTemplateRecord | null {
  const base = SECTOR_TEMPLATES[category];
  if (!base) return null;
  const db = getDb();
  const now = new Date().toISOString();
  const cleanedMilestones = patch.suggestedMilestones.map((m) => m.trim()).filter(Boolean);
  db.prepare(
    `INSERT INTO report_templates (category, standard_intro, standard_technical, standard_market, suggested_milestones, is_customized, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(category) DO UPDATE SET
       standard_intro = excluded.standard_intro,
       standard_technical = excluded.standard_technical,
       standard_market = excluded.standard_market,
       suggested_milestones = excluded.suggested_milestones,
       is_customized = 1,
       updated_at = excluded.updated_at`
  ).run(
    category,
    patch.standardIntroParagraph.trim(),
    patch.standardTechnicalParagraph.trim(),
    patch.standardMarketParagraph.trim(),
    JSON.stringify(cleanedMilestones),
    now
  );
  return {
    category: base.category,
    label: base.label,
    shortLabel: base.shortLabel,
    summary: base.summary,
    standardIntroParagraph: patch.standardIntroParagraph.trim(),
    standardTechnicalParagraph: patch.standardTechnicalParagraph.trim(),
    standardMarketParagraph: patch.standardMarketParagraph.trim(),
    suggestedMilestones: cleanedMilestones,
    isCustomized: true,
    updatedAt: now,
  };
}

export function resetReportTemplate(category: BusinessCategory): ReportTemplateRecord | null {
  const base = SECTOR_TEMPLATES[category];
  if (!base) return null;
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO report_templates (category, standard_intro, standard_technical, standard_market, suggested_milestones, is_customized, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT(category) DO UPDATE SET
       standard_intro = excluded.standard_intro,
       standard_technical = excluded.standard_technical,
       standard_market = excluded.standard_market,
       suggested_milestones = excluded.suggested_milestones,
       is_customized = 0,
       updated_at = excluded.updated_at`
  ).run(
    category,
    base.standardIntroParagraph,
    base.standardTechnicalParagraph,
    base.standardMarketParagraph,
    JSON.stringify(base.suggestedMilestones),
    now
  );
  return {
    category: base.category,
    label: base.label,
    shortLabel: base.shortLabel,
    summary: base.summary,
    standardIntroParagraph: base.standardIntroParagraph,
    standardTechnicalParagraph: base.standardTechnicalParagraph,
    standardMarketParagraph: base.standardMarketParagraph,
    suggestedMilestones: [...base.suggestedMilestones],
    isCustomized: false,
    updatedAt: now,
  };
}

// ============================================================
// Generated Report History (stored offline in SQLite + exports/)
// ============================================================

export function recordGeneratedReport(params: {
  projectReportId: string;
  projectTitle: string;
  businessName: string;
  format: GeneratedReportFormat;
  fileName: string;
  storedName: string;
  fileSize: number;
  themeId: string;
}): GeneratedReportRecord {
  const db = getDb();
  const id = `exp_${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO generated_reports (id, project_report_id, project_title, business_name, format, file_name, stored_name, file_size, theme_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.projectReportId,
    params.projectTitle,
    params.businessName,
    params.format,
    params.fileName,
    params.storedName,
    params.fileSize,
    params.themeId,
    now
  );
  return {
    id,
    projectReportId: params.projectReportId,
    projectTitle: params.projectTitle,
    businessName: params.businessName,
    format: params.format,
    fileName: params.fileName,
    storedName: params.storedName,
    fileSize: params.fileSize,
    themeId: params.themeId,
    fileExists: true,
    createdAt: now,
  };
}

export function listGeneratedReports(projectReportId?: string): GeneratedReportRecord[] {
  const db = getDb();
  const rows = (
    projectReportId
      ? db
          .prepare(
            'SELECT id, project_report_id, project_title, business_name, format, file_name, stored_name, file_size, theme_id, created_at FROM generated_reports WHERE project_report_id = ? ORDER BY created_at DESC LIMIT 100'
          )
          .all(projectReportId)
      : db
          .prepare(
            'SELECT id, project_report_id, project_title, business_name, format, file_name, stored_name, file_size, theme_id, created_at FROM generated_reports ORDER BY created_at DESC LIMIT 100'
          )
          .all()
  ) as Array<{
    id: string;
    project_report_id: string;
    project_title: string;
    business_name: string;
    format: GeneratedReportFormat;
    file_name: string;
    stored_name: string;
    file_size: number;
    theme_id: string;
    created_at: string;
  }>;

  return rows.map((r) => {
    const filePath = safeExportPath(r.stored_name);
    return {
      id: r.id,
      projectReportId: r.project_report_id,
      projectTitle: r.project_title,
      businessName: r.business_name,
      format: r.format,
      fileName: r.file_name,
      storedName: r.stored_name,
      fileSize: r.file_size,
      themeId: r.theme_id,
      fileExists: Boolean(filePath && fs.existsSync(filePath)),
      createdAt: r.created_at,
    };
  });
}

export function getGeneratedReport(id: string): GeneratedReportRecord | null {
  const db = getDb();
  const r = db
    .prepare(
      'SELECT id, project_report_id, project_title, business_name, format, file_name, stored_name, file_size, theme_id, created_at FROM generated_reports WHERE id = ?'
    )
    .get(id) as
    | {
        id: string;
        project_report_id: string;
        project_title: string;
        business_name: string;
        format: GeneratedReportFormat;
        file_name: string;
        stored_name: string;
        file_size: number;
        theme_id: string;
        created_at: string;
      }
    | undefined;
  if (!r) return null;
  const filePath = safeExportPath(r.stored_name);
  return {
    id: r.id,
    projectReportId: r.project_report_id,
    projectTitle: r.project_title,
    businessName: r.business_name,
    format: r.format,
    fileName: r.file_name,
    storedName: r.stored_name,
    fileSize: r.file_size,
    themeId: r.theme_id,
    fileExists: Boolean(filePath && fs.existsSync(filePath)),
    createdAt: r.created_at,
  };
}

export function deleteGeneratedReport(id: string): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT stored_name FROM generated_reports WHERE id = ?')
    .get(id) as { stored_name: string } | undefined;
  if (!row) return false;
  db.prepare('DELETE FROM generated_reports WHERE id = ?').run(id);
  const p = safeExportPath(row.stored_name);
  if (p && fs.existsSync(p)) {
    try { fs.unlinkSync(p); } catch { /* ignore */ }
  }
  return true;
}

// ============================================================
// Storage Directory Inspection, Switching & Snapshot Backups
// ============================================================

function dirStats(dir: string): { count: number; bytes: number } {
  if (!fs.existsSync(dir)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(dir)) {
    const p = path.join(dir, entry);
    try {
      const st = fs.statSync(p);
      if (st.isFile()) {
        count++;
        bytes += st.size;
      }
    } catch {
      // ignore
    }
  }
  return { count, bytes };
}

export function getStorageInfo(): StorageInfo {
  getDb();
  let dbSizeBytes = 0;
  if (fs.existsSync(activeLayout.dbPath)) {
    try {
      dbSizeBytes = fs.statSync(activeLayout.dbPath).size;
      const wal = `${activeLayout.dbPath}-wal`;
      if (fs.existsSync(wal)) dbSizeBytes += fs.statSync(wal).size;
    } catch {
      // ignore
    }
  }
  const uploads = dirStats(activeLayout.uploadsDir);
  const exportsInfo = dirStats(activeLayout.exportsDir);
  const backups = dirStats(activeLayout.backupsDir);

  const recentBackups: StorageInfo['recentBackups'] = [];
  if (fs.existsSync(activeLayout.backupsDir)) {
    for (const entry of fs.readdirSync(activeLayout.backupsDir)) {
      const p = safeBackupPath(entry);
      if (!p) continue;
      try {
        const st = fs.statSync(p);
        if (st.isFile()) {
          recentBackups.push({
            fileName: entry,
            sizeBytes: st.size,
            updatedAt: st.mtime.toISOString(),
          });
        }
      } catch {
        // ignore
      }
    }
    recentBackups.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  return {
    platform: process.platform,
    dataDir: activeLayout.dataDir,
    dbPath: activeLayout.dbPath,
    uploadsDir: activeLayout.uploadsDir,
    exportsDir: activeLayout.exportsDir,
    backupsDir: activeLayout.backupsDir,
    defaultDir: activeLayout.defaultDir,
    windowsDefaultHint: activeLayout.windowsDefaultHint,
    configFilePath: activeLayout.configFilePath,
    isCustomDir: activeLayout.isCustomDir,
    dbSizeBytes,
    uploadsCount: uploads.count,
    uploadsSizeBytes: uploads.bytes,
    exportsCount: exportsInfo.count,
    exportsSizeBytes: exportsInfo.bytes,
    backupsCount: backups.count,
    backupsSizeBytes: backups.bytes,
    totalSizeBytes: dbSizeBytes + uploads.bytes + exportsInfo.bytes + backups.bytes,
    recentBackups: recentBackups.slice(0, 8),
  };
}

export function createLocalSnapshotBackup(): { fileName: string; filePath: string; sizeBytes: number } {
  const db = getDb();
  ensureDirs(activeLayout);
  try {
    db.exec('PRAGMA wal_checkpoint(FULL);');
  } catch {
    // non-fatal
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `arthareport-backup-${stamp}.sqlite`;
  const target = safeBackupPath(fileName);
  if (!target) {
    throw new Error('Could not resolve backup destination path.');
  }
  fs.copyFileSync(activeLayout.dbPath, target);
  const sizeBytes = fs.statSync(target).size;
  return { fileName, filePath: target, sizeBytes };
}

function copyDirContents(srcDir: string, dstDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir)) {
    const src = path.join(srcDir, entry);
    const dst = path.join(dstDir, entry);
    try {
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, dst);
      }
    } catch {
      // ignore individual unreadable files
    }
  }
}

export function switchStorageDir(newDirRaw: string | null, copyExistingData: boolean): StorageInfo {
  const currentDb = getDb();
  const prevLayout = { ...activeLayout };

  let targetDir: string | null = null;
  if (newDirRaw !== null && newDirRaw.trim() !== '') {
    const validation = validateStorageDirectoryInput(newDirRaw);
    if (!validation.ok) {
      throw new Error(validation.error);
    }
    targetDir = validation.resolved;
  }

  // Test write access before mutating config
  const destinationDir = targetDir ?? prevLayout.defaultDir;
  if (path.resolve(destinationDir) !== path.resolve(prevLayout.dataDir)) {
    fs.mkdirSync(destinationDir, { recursive: true });
    const probe = path.join(destinationDir, `.write-test-${crypto.randomUUID()}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);

    if (copyExistingData) {
      try {
        currentDb.exec('PRAGMA wal_checkpoint(FULL);');
      } catch {
        // non-fatal
      }
      if (fs.existsSync(prevLayout.dbPath)) {
        fs.copyFileSync(prevLayout.dbPath, path.join(destinationDir, path.basename(prevLayout.dbPath)));
      }
      copyDirContents(prevLayout.uploadsDir, path.join(destinationDir, 'uploads'));
      copyDirContents(prevLayout.exportsDir, path.join(destinationDir, 'exports'));
      copyDirContents(prevLayout.backupsDir, path.join(destinationDir, 'backups'));
    }
  }

  writeStorageConfig(targetDir, prevLayout.configFilePath);

  // Close current SQLite connection and reopen at new location
  try {
    currentDb.close();
  } catch {
    // ignore
  }
  dbInstance = null;
  syncExportedPaths(resolveStorageLayout());
  getDb();
  return getStorageInfo();
}

export interface BackupBundle {
  app: 'ArthaReport';
  version: 1;
  exportedAt: string;
  settings: AppSettings;
  businesses: Array<{ id: string; name: string; constitution: string; category: string; data: string; created_at: string; updated_at: string }>;
  projectReports: Array<{ id: string; business_id: string; title: string; category: string; status: string; first_projection_year: number; projection_years: number; data: string; created_at: string; updated_at: string }>;
  supportingDocuments: Array<{ id: string; project_report_id: string; file_name: string; stored_name: string; file_type: string; doc_category: string; file_size: number; created_at: string }>;
  auditLogs: Array<{ id: string; project_report_id: string; entity_type: string; entity_id: string; field_name: string; old_value: string; new_value: string; reason: string; updated_at: string }>;
  files: Record<string, string>; // storedName -> base64
}

export function createBackupBundle(): BackupBundle {
  const db = getDb();
  const settings = getSettings();
  const businesses = db.prepare('SELECT * FROM businesses').all() as BackupBundle['businesses'];
  const projectReports = db.prepare('SELECT * FROM project_reports').all() as BackupBundle['projectReports'];
  const supportingDocuments = db.prepare('SELECT * FROM supporting_documents').all() as BackupBundle['supportingDocuments'];
  const auditLogs = db.prepare('SELECT * FROM audit_logs').all() as BackupBundle['auditLogs'];
  const files: Record<string, string> = {};

  if (fs.existsSync(UPLOADS_DIR)) {
    for (const entry of fs.readdirSync(UPLOADS_DIR)) {
      const p = safeUploadPath(entry);
      if (p && fs.existsSync(p) && fs.statSync(p).isFile()) {
        files[entry] = fs.readFileSync(p).toString('base64');
      }
    }
  }

  return {
    app: 'ArthaReport',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    businesses,
    projectReports,
    supportingDocuments,
    auditLogs,
    files,
  };
}

export function restoreBackupBundle(bundle: BackupBundle): { businesses: number; projects: number; files: number } {
  if (!bundle || bundle.app !== 'ArthaReport' || bundle.version !== 1 || !Array.isArray(bundle.businesses) || !Array.isArray(bundle.projectReports)) {
    throw new Error('Invalid ArthaReport backup bundle format.');
  }

  ensureDirs(activeLayout);
  // Create safety snapshot before overwriting
  if (fs.existsSync(activeLayout.dbPath)) {
    const snap = path.resolve(activeLayout.backupsDir, `pre-restore-${Date.now()}.sqlite`);
    fs.copyFileSync(activeLayout.dbPath, snap);
  }

  const db = getDb();
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM audit_logs; DELETE FROM supporting_documents; DELETE FROM project_reports; DELETE FROM businesses;');
    const now = new Date().toISOString();
    db.prepare('INSERT INTO user_profile (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').run(
      JSON.stringify({ ...DEFAULT_SETTINGS, ...(bundle.settings || {}) }),
      now
    );

    const insBiz = db.prepare('INSERT INTO businesses (id, name, constitution, category, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const b of bundle.businesses) {
      insBiz.run(b.id, b.name, b.constitution, b.category, b.data, b.created_at, b.updated_at);
    }

    const insPrj = db.prepare('INSERT INTO project_reports (id, business_id, title, category, status, first_projection_year, projection_years, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const p of bundle.projectReports) {
      insPrj.run(p.id, p.business_id, p.title, p.category, p.status, p.first_projection_year, p.projection_years, p.data, p.created_at, p.updated_at);
    }

    const insDoc = db.prepare('INSERT INTO supporting_documents (id, project_report_id, file_name, stored_name, file_type, doc_category, file_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    for (const d of bundle.supportingDocuments || []) {
      insDoc.run(d.id, d.project_report_id, d.file_name, d.stored_name, d.file_type, d.doc_category, d.file_size, d.created_at);
    }

    const insAud = db.prepare('INSERT INTO audit_logs (id, project_report_id, entity_type, entity_id, field_name, old_value, new_value, reason, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const a of bundle.auditLogs || []) {
      insAud.run(a.id, a.project_report_id, a.entity_type, a.entity_id, a.field_name, a.old_value, a.new_value, a.reason || '', a.updated_at);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  let fileCount = 0;
  for (const [name, b64] of Object.entries(bundle.files || {})) {
    const target = safeUploadPath(name);
    if (target && typeof b64 === 'string') {
      fs.writeFileSync(target, Buffer.from(b64, 'base64'));
      fileCount++;
    }
  }

  return {
    businesses: bundle.businesses.length,
    projects: bundle.projectReports.length,
    files: fileCount,
  };
}
