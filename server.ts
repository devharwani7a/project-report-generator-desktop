import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  addSupportingDocument,
  createBackupBundle,
  createBusiness,
  createLocalSnapshotBackup,
  createProject,
  deleteBusiness,
  deleteGeneratedReport,
  deleteProject,
  deleteSupportingDocument,
  duplicateProject,
  getAuditLogs,
  getBusiness,
  getDashboardStats,
  getDb,
  getGeneratedReport,
  getProject,
  getSettings,
  getStorageInfo,
  getStorageLayout,
  listBusinesses,
  listGeneratedReports,
  listProjects,
  listReportTemplates,
  recordGeneratedReport,
  resetReportTemplate,
  restoreBackupBundle,
  safeBackupPath,
  safeExportPath,
  safeUploadPath,
  saveProject,
  saveReportTemplate,
  saveSettings,
  switchStorageDir,
  updateBusiness,
} from './lib/db/sqlite';
import { businessCategorySchema, businessCreateSchema, projectCreateSchema, settingsSchema } from './lib/validations/schemas';
import { runFinancialEngine } from './lib/financial-model/engine';
import { generateProjectPDF } from './lib/document-generation/pdf';
import { generateProjectExcel } from './lib/document-generation/excel';
import { generateProjectWord } from './lib/document-generation/word';
import { generateProjectHTML, generateProjectMarkdown } from './lib/document-generation/text-exports';
import type { BusinessCategory, GeneratedReportFormat, ProjectReportData } from './lib/types';

const ALLOWED_DOC_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.csv', '.xlsx', '.xls', '.doc', '.docx', '.txt']);
const ALLOWED_LOGO_EXTS = new Set(['.png', '.jpg', '.jpeg']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function sanitizeDownloadName(raw: string): string {
  return (raw || 'project-report').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80) || 'project-report';
}

function decodeBase64DataUrl(dataUrl: string): { mime: string; buffer: Buffer } | null {
  const m = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  return { mime: m[1], buffer: Buffer.from(m[2], 'base64') };
}

function persistExportAndRecord(params: {
  project: ProjectReportData;
  format: GeneratedReportFormat;
  fileName: string;
  ext: string;
  themeId: string;
  buffer: Buffer;
}) {
  const storedName = `export_${crypto.randomUUID()}.${params.ext}`;
  const target = safeExportPath(storedName);
  if (target) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, params.buffer);
  }
  return recordGeneratedReport({
    projectReportId: params.project.id,
    projectTitle: params.project.title || 'Untitled Report',
    businessName: params.project.business?.name || '',
    format: params.format,
    fileName: params.fileName,
    storedName,
    fileSize: params.buffer.length,
    themeId: params.themeId,
  });
}

async function startServer() {
  // Initialize local SQLite DB immediately on boot
  getDb();
  const layout = getStorageLayout();
  fs.mkdirSync(layout.uploadsDir, { recursive: true });
  fs.mkdirSync(layout.exportsDir, { recursive: true });
  fs.mkdirSync(layout.backupsDir, { recursive: true });

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Basic security headers for local app
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: 'local-sqlite-offline', dataDir: getStorageLayout().dataDir });
  });

  // Offline Local Storage Management
  app.get('/api/storage', (_req, res) => {
    res.json(getStorageInfo());
  });

  app.put('/api/storage', (req, res) => {
    const { dataDir, copyExisting = true, resetToDefault = false } = req.body || {};
    if (!resetToDefault && typeof dataDir !== 'string') {
      res.status(400).json({ error: 'Provide a valid absolute folder path.' });
      return;
    }
    try {
      const info = switchStorageDir(resetToDefault ? null : dataDir, Boolean(copyExisting));
      res.json(info);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to switch storage folder.' });
    }
  });

  app.post('/api/storage/snapshot', (_req, res) => {
    try {
      const snap = createLocalSnapshotBackup();
      res.status(201).json({ ok: true, backup: snap, storage: getStorageInfo() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create local snapshot.' });
    }
  });

  app.get('/api/storage/backups/:filename', (req, res) => {
    const target = safeBackupPath(req.params.filename);
    if (!target || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${path.basename(target)}"`);
    res.sendFile(target);
  });

  // SQLite-backed Report Templates
  app.get('/api/templates', (_req, res) => {
    res.json({ templates: listReportTemplates() });
  });

  app.put('/api/templates/:category', (req, res) => {
    const catParsed = businessCategorySchema.safeParse(req.params.category);
    if (!catParsed.success) {
      res.status(400).json({ error: 'Invalid sector category.' });
      return;
    }
    const body = req.body || {};
    const intro = typeof body.standardIntroParagraph === 'string' ? body.standardIntroParagraph : '';
    const tech = typeof body.standardTechnicalParagraph === 'string' ? body.standardTechnicalParagraph : '';
    const market = typeof body.standardMarketParagraph === 'string' ? body.standardMarketParagraph : '';
    const milestones = Array.isArray(body.suggestedMilestones)
      ? body.suggestedMilestones.filter((m: unknown): m is string => typeof m === 'string').slice(0, 30)
      : [];
    const saved = saveReportTemplate(catParsed.data as BusinessCategory, {
      standardIntroParagraph: intro.slice(0, 5000),
      standardTechnicalParagraph: tech.slice(0, 5000),
      standardMarketParagraph: market.slice(0, 5000),
      suggestedMilestones: milestones.map((m: string) => m.slice(0, 200)),
    });
    if (!saved) {
      res.status(404).json({ error: 'Template not found.' });
      return;
    }
    res.json(saved);
  });

  app.post('/api/templates/:category/reset', (req, res) => {
    const catParsed = businessCategorySchema.safeParse(req.params.category);
    if (!catParsed.success) {
      res.status(400).json({ error: 'Invalid sector category.' });
      return;
    }
    const reset = resetReportTemplate(catParsed.data as BusinessCategory);
    if (!reset) {
      res.status(404).json({ error: 'Template not found.' });
      return;
    }
    res.json(reset);
  });

  // Generated Report History
  app.get('/api/exports', (req, res) => {
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
    res.json({ exports: listGeneratedReports(projectId) });
  });

  app.get('/api/exports/:id/download', (req, res) => {
    const record = getGeneratedReport(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Export record not found.' });
      return;
    }
    const target = safeExportPath(record.storedName);
    if (!target || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Exported file is no longer present on disk.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeDownloadName(path.parse(record.fileName).name)}${path.extname(record.fileName)}"`);
    res.sendFile(target);
  });

  app.delete('/api/exports/:id', (req, res) => {
    const ok = deleteGeneratedReport(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Export record not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Dashboard
  app.get('/api/dashboard', (_req, res) => {
    res.json(getDashboardStats());
  });

  // Settings
  app.get('/api/settings', (_req, res) => {
    res.json(getSettings());
  });

  app.put('/api/settings', (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid settings payload', details: parsed.error.flatten() });
      return;
    }
    const saved = saveSettings(parsed.data);
    res.json(saved);
  });

  app.post('/api/settings/logo', (req, res) => {
    const { fileName, dataUrl } = req.body || {};
    if (typeof fileName !== 'string' || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'fileName and dataUrl are required' });
      return;
    }
    const ext = path.extname(fileName).toLowerCase();
    if (!ALLOWED_LOGO_EXTS.has(ext)) {
      res.status(400).json({ error: 'Logo must be a PNG or JPG image.' });
      return;
    }
    const decoded = decodeBase64DataUrl(dataUrl);
    if (!decoded || decoded.buffer.length === 0 || decoded.buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'Invalid or oversized image (max 5 MB).' });
      return;
    }
    const storedName = `logo_${crypto.randomUUID()}${ext}`;
    const target = safeUploadPath(storedName);
    if (!target) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }
    fs.writeFileSync(target, decoded.buffer);
    const current = getSettings();
    const updated = saveSettings({ ...current, logoFilename: storedName });
    res.json(updated);
  });

  // Serve safe uploaded file
  app.get('/api/uploads/:filename', (req, res) => {
    const target = safeUploadPath(req.params.filename);
    if (!target || !fs.existsSync(target)) {
      res.status(404).json({ error: 'File not found' });
      return;
    }
    res.sendFile(target);
  });

  // Businesses
  app.get('/api/businesses', (_req, res) => {
    res.json({ businesses: listBusinesses() });
  });

  app.get('/api/businesses/:id', (req, res) => {
    const biz = getBusiness(req.params.id);
    if (!biz) {
      res.status(404).json({ error: 'Business not found' });
      return;
    }
    res.json(biz);
  });

  app.post('/api/businesses', (req, res) => {
    const parsed = businessCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    const created = createBusiness(parsed.data);
    res.status(201).json(created);
  });

  app.put('/api/businesses/:id', (req, res) => {
    const parsed = businessCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    const updated = updateBusiness(req.params.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: 'Business not found' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/businesses/:id', (req, res) => {
    const ok = deleteBusiness(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Business not found' });
      return;
    }
    res.json({ ok: true });
  });

  // Project Reports
  app.get('/api/projects', (_req, res) => {
    res.json({ projects: listProjects() });
  });

  app.get('/api/projects/:id', (req, res) => {
    const project = getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project report not found' });
      return;
    }
    res.json(project);
  });

  app.post('/api/projects', (req, res) => {
    const parsed = projectCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Validation failed', details: parsed.error.flatten() });
      return;
    }
    const created = createProject(parsed.data);
    res.status(201).json(created);
  });

  app.put('/api/projects/:id', (req, res) => {
    const body = req.body as ProjectReportData;
    if (!body || typeof body !== 'object' || !body.business || !body.assumptions) {
      res.status(400).json({ error: 'Invalid project report payload' });
      return;
    }
    const updated = saveProject(req.params.id, body);
    if (!updated) {
      res.status(404).json({ error: 'Project report not found' });
      return;
    }
    res.json(updated);
  });

  app.delete('/api/projects/:id', (req, res) => {
    const ok = deleteProject(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Project report not found' });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/projects/:id/duplicate', (req, res) => {
    const copy = duplicateProject(req.params.id);
    if (!copy) {
      res.status(404).json({ error: 'Project report not found' });
      return;
    }
    res.status(201).json(copy);
  });

  // Supporting Documents
  app.post('/api/projects/:id/documents', (req, res) => {
    const project = getProject(req.params.id);
    if (!project) {
      res.status(404).json({ error: 'Project report not found' });
      return;
    }
    const { fileName, docCategory, dataUrl } = req.body || {};
    if (typeof fileName !== 'string' || typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'fileName and dataUrl are required' });
      return;
    }
    const ext = path.extname(fileName).toLowerCase();
    if (!ALLOWED_DOC_EXTS.has(ext)) {
      res.status(400).json({ error: `Unsupported file type (${ext}). Allowed: PDF, PNG, JPG, CSV, XLSX, DOCX, TXT.` });
      return;
    }
    const decoded = decodeBase64DataUrl(dataUrl);
    if (!decoded || decoded.buffer.length === 0 || decoded.buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'Invalid or oversized file (max 5 MB).' });
      return;
    }
    const storedName = `doc_${crypto.randomUUID()}${ext}`;
    const target = safeUploadPath(storedName);
    if (!target) {
      res.status(400).json({ error: 'Invalid file path' });
      return;
    }
    fs.writeFileSync(target, decoded.buffer);
    const savedDoc = addSupportingDocument({
      projectReportId: project.id,
      fileName: path.basename(fileName).slice(0, 180),
      storedName,
      fileType: decoded.mime,
      docCategory: typeof docCategory === 'string' ? docCategory.slice(0, 80) : 'Other Registration',
      fileSize: decoded.buffer.length,
    });
    res.status(201).json(savedDoc);
  });

  app.delete('/api/projects/:id/documents/:docId', (req, res) => {
    const ok = deleteSupportingDocument(req.params.id, req.params.docId);
    if (!ok) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ ok: true });
  });

  // Audit logs
  app.get('/api/projects/:id/audit-logs', (req, res) => {
    res.json({ logs: getAuditLogs(req.params.id) });
  });

  // Document Exports (PDF, Excel, Word, HTML, Markdown) — saved locally & logged in SQLite history
  app.get('/api/projects/:id/export/pdf', async (req, res) => {
    try {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'Project report not found' });
        return;
      }
      const settings = getSettings();
      const output = runFinancialEngine(project);
      const themeId = typeof req.query.theme === 'string' ? req.query.theme : 'green';
      const buffer = await generateProjectPDF(project, output, settings, themeId);
      const fname = `${sanitizeDownloadName(project.business.name || project.title)}_Project_Report.pdf`;
      persistExportAndRecord({ project, format: 'PDF', fileName: fname, ext: 'pdf', themeId, buffer });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buffer);
    } catch (err) {
      console.error('PDF export failed:', err);
      res.status(500).json({ error: 'Failed to generate PDF report.' });
    }
  });

  app.get('/api/projects/:id/export/excel', async (req, res) => {
    try {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'Project report not found' });
        return;
      }
      const settings = getSettings();
      const output = runFinancialEngine(project);
      const themeId = typeof req.query.theme === 'string' ? req.query.theme : 'green';
      const buffer = await generateProjectExcel(project, output, settings, themeId);
      const fname = `${sanitizeDownloadName(project.business.name || project.title)}_Financial_Model.xlsx`;
      persistExportAndRecord({ project, format: 'EXCEL', fileName: fname, ext: 'xlsx', themeId, buffer });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buffer);
    } catch (err) {
      console.error('Excel export failed:', err);
      res.status(500).json({ error: 'Failed to generate Excel workbook.' });
    }
  });

  app.get('/api/projects/:id/export/word', async (req, res) => {
    try {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'Project report not found' });
        return;
      }
      const settings = getSettings();
      const output = runFinancialEngine(project);
      const themeId = typeof req.query.theme === 'string' ? req.query.theme : 'green';
      const buffer = await generateProjectWord(project, output, settings, themeId);
      const fname = `${sanitizeDownloadName(project.business.name || project.title)}_Project_Report.docx`;
      persistExportAndRecord({ project, format: 'WORD', fileName: fname, ext: 'docx', themeId, buffer });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buffer);
    } catch (err) {
      console.error('Word export failed:', err);
      res.status(500).json({ error: 'Failed to generate Word document.' });
    }
  });

  app.get('/api/projects/:id/export/html', (req, res) => {
    try {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'Project report not found' });
        return;
      }
      const settings = getSettings();
      const output = runFinancialEngine(project);
      const themeId = typeof req.query.theme === 'string' ? req.query.theme : 'green';
      const html = generateProjectHTML(project, output, settings, themeId);
      const buffer = Buffer.from(html, 'utf8');
      const fname = `${sanitizeDownloadName(project.business.name || project.title)}_Project_Report.html`;
      persistExportAndRecord({ project, format: 'HTML', fileName: fname, ext: 'html', themeId, buffer });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buffer);
    } catch (err) {
      console.error('HTML export failed:', err);
      res.status(500).json({ error: 'Failed to generate HTML report.' });
    }
  });

  app.get('/api/projects/:id/export/markdown', (req, res) => {
    try {
      const project = getProject(req.params.id);
      if (!project) {
        res.status(404).json({ error: 'Project report not found' });
        return;
      }
      const settings = getSettings();
      const output = runFinancialEngine(project);
      const md = generateProjectMarkdown(project, output, settings);
      const buffer = Buffer.from(md, 'utf8');
      const fname = `${sanitizeDownloadName(project.business.name || project.title)}_Project_Report.md`;
      persistExportAndRecord({ project, format: 'MARKDOWN', fileName: fname, ext: 'md', themeId: 'green', buffer });
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      res.send(buffer);
    } catch (err) {
      console.error('Markdown export failed:', err);
      res.status(500).json({ error: 'Failed to generate Markdown report.' });
    }
  });

  // Backup & Restore
  app.get('/api/backup', (_req, res) => {
    const bundle = createBackupBundle();
    const fname = `arthareport_backup_${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.send(JSON.stringify(bundle));
  });

  app.post('/api/restore', (req, res) => {
    try {
      const result = restoreBackupBundle(req.body);
      res.json({ ok: true, restored: result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
    }
  });

  // Vite middleware in dev / static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`ArthaReport local server running on http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
