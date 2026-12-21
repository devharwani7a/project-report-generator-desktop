import test from 'node:test';
import assert from 'node:assert/strict';
import { buildManufacturingTestFixture } from '../financial-model/sample-fixture';
import { runFinancialEngine } from '../financial-model/engine';
import { DEFAULT_SETTINGS } from '../db/sqlite';
import { escapeHtml, generateProjectHTML, generateProjectMarkdown } from './text-exports';

test('escapeHtml neutralizes HTML injection characters', () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script> & \'test\''),
    '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;'
  );
});

test('generateProjectMarkdown renders structured report with Indian currency and key tables', () => {
  const project = buildManufacturingTestFixture();
  const output = runFinancialEngine(project);
  const md = generateProjectMarkdown(project, output, DEFAULT_SETTINGS);

  assert.ok(md.includes(`# ${project.title}`));
  assert.ok(md.includes('Projected Profit & Loss Account'));
  assert.ok(md.includes('Projected Balance Sheet — Equity & Liabilities'));
  assert.ok(md.includes('Projected Balance Sheet — Assets'));
  assert.ok(md.includes('DSCR Analysis'));
  assert.ok(md.includes('FY 2026-27'));
  assert.ok(md.includes('₹'));
});

test('generateProjectHTML renders standalone themed document and escapes untrusted fields', () => {
  const project = buildManufacturingTestFixture();
  project.title = 'Test <img src=x onerror=alert(1)> Report';
  const output = runFinancialEngine(project);
  const html = generateProjectHTML(project, output, DEFAULT_SETTINGS, 'blue');

  assert.ok(html.includes('<!doctype html>'));
  assert.ok(html.includes('#1E3A8A')); // Royal Blue theme accent
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('Projected Profit &amp; Loss Account'));
});
