import type { AppSettings, ProjectReportData, ProjectionOutput } from '../types';
import { formatDSCR, formatINR, formatPercent, getScaleLabel } from '../formatting/indian';
import { resolveReportTheme } from '../formatting/themes';
import { CONSTITUTION_LABELS, PROPOSAL_NATURE_LABELS, SECTOR_TEMPLATES } from '../templates/sectors';

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function mdCell(input: unknown): string {
  return String(input ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

export function generateProjectMarkdown(
  project: ProjectReportData,
  output: ProjectionOutput,
  settings: AppSettings
): string {
  const scale = settings.defaultCurrencyScale || 'LAKHS';
  const scaleLabel = getScaleLabel(scale);
  const money = (v: number) => formatINR(v, { scale, showParensForNegative: true });
  const isCompany = ['PRIVATE_LIMITED', 'PUBLIC_LIMITED', 'OPC'].includes(project.constitution);
  const equityLabel = isCompany ? 'Share Capital' : 'Capital Account';

  const lines: string[] = [];
  lines.push(`# ${project.title || 'Project Report'}`);
  lines.push('');
  lines.push(`**${settings.coverSubtitle || 'Bank Loan Project Report'}**`);
  lines.push('');
  lines.push(`| Field | Details |`);
  lines.push(`| --- | --- |`);
  lines.push(`| Business Name | ${mdCell(project.business.name || '—')} |`);
  lines.push(`| Constitution | ${mdCell(CONSTITUTION_LABELS[project.constitution])} |`);
  lines.push(`| Sector | ${mdCell(SECTOR_TEMPLATES[project.businessCategory]?.label || project.businessCategory)} |`);
  lines.push(`| Proposal Nature | ${mdCell(project.proposalNatures.map((n) => PROPOSAL_NATURE_LABELS[n]).join(', '))} |`);
  lines.push(`| Location | ${mdCell(project.projectLocation || '—')} |`);
  lines.push(`| Projection Period | ${mdCell(`${output.fyLabels[0]} to ${output.fyLabels[output.fyLabels.length - 1]}`)} |`);
  lines.push(`| Display Scale | ${mdCell(scaleLabel)} |`);
  lines.push(`| Total Project Cost | ${mdCell(money(output.totalProjectCost))} |`);
  lines.push(`| Assured Means of Finance | ${mdCell(money(output.totalAssuredMeansOfFinance))} |`);
  lines.push(`| Average DSCR | ${mdCell(formatDSCR(output.averageDSCR))} |`);
  lines.push('');

  const activeChapters = [...project.narratives].filter((c) => c.included).sort((a, b) => a.sortOrder - b.sortOrder);

  const pushMatrix = (title: string, rowHeader: string, headers: string[], rows: Array<string[]>) => {
    lines.push(`### ${title}`);
    lines.push('');
    lines.push(`| ${[rowHeader, ...headers].map(mdCell).join(' | ')} |`);
    lines.push(`| --- | ${headers.map(() => '---:').join(' | ')} |`);
    for (const r of rows) {
      lines.push(`| ${r.map(mdCell).join(' | ')} |`);
    }
    lines.push('');
  };

  activeChapters.forEach((ch, idx) => {
    lines.push(`## ${idx + 1}. ${ch.title}`);
    lines.push('');
    if (ch.content?.trim()) {
      lines.push(ch.content.trim());
      lines.push('');
    }

    if (ch.sectionKey === 'promoter_background' && project.business.promoters.length > 0) {
      const promoters = project.business.promoters.filter((p) => p.includeInReport !== false);
      if (promoters.length > 0) {
        pushMatrix(
          `Promoter Details (${scaleLabel})`,
          'Promoter',
          ['Qualification', 'Contribution', 'Share'],
          promoters.map((p) => [
            `${p.name} (${p.designation})`,
            p.educationalQualification || '—',
            money(p.capitalContribution),
            formatPercent(p.ownershipPercentage, 1),
          ])
        );
      }
    }

    if (ch.sectionKey === 'project_cost') {
      pushMatrix(
        `Project Cost Breakdown (${scaleLabel})`,
        'Category',
        ['Particulars', 'Amount'],
        [
          ...project.projectCosts.map((c) => [c.category.replace(/_/g, ' '), c.description || c.subCategory, money(c.amount)]),
          ['**Total**', '**Total Project Cost**', `**${money(output.totalProjectCost)}**`],
        ]
      );
    }

    if (ch.sectionKey === 'means_of_finance') {
      pushMatrix(
        `Means of Finance (${scaleLabel})`,
        'Source',
        ['Status', 'Amount'],
        [
          ...project.financeSources.map((f) => [
            `${f.sourceType.replace(/_/g, ' ')} — ${f.description}`,
            f.status,
            money(f.amount),
          ]),
          ['**Total**', '**Assured Sources**', `**${money(output.totalAssuredMeansOfFinance)}**`],
        ]
      );
    }

    if (ch.sectionKey === 'financial_performance' && output.historicalPL.length > 0) {
      pushMatrix(
        `Historical Profit & Loss (${scaleLabel})`,
        'Particulars',
        output.historicalPL.map((h) => `${h.fyLabel} (${h.status === 'PROVISIONAL' ? 'Prov.' : 'Actual'})`),
        [
          ['Total Revenue', ...output.historicalPL.map((h) => money(h.data.totalRevenue))],
          ['Direct Costs / COGS', ...output.historicalPL.map((h) => money(h.data.totalDirectCost))],
          ['**Gross Profit**', ...output.historicalPL.map((h) => `**${money(h.data.grossProfit)}**`)],
          ['Operating Expenses', ...output.historicalPL.map((h) => money(h.data.totalOperatingExpenses))],
          ['**EBITDA**', ...output.historicalPL.map((h) => `**${money(h.data.ebitda)}**`)],
          ['Depreciation', ...output.historicalPL.map((h) => money(h.data.depreciation))],
          ['Interest & Finance Costs', ...output.historicalPL.map((h) => money(h.data.interest))],
          ['Profit Before Tax (PBT)', ...output.historicalPL.map((h) => money(h.data.pbt))],
          ['Income Tax', ...output.historicalPL.map((h) => money(h.data.incomeTax))],
          ['**Profit After Tax (PAT)**', ...output.historicalPL.map((h) => `**${money(h.data.pat)}**`)],
        ]
      );
    }

    if (ch.sectionKey === 'machinery_equipment' && output.depreciationSchedule.length > 0) {
      pushMatrix(
        `Fixed Assets & Depreciation Schedule (${scaleLabel})`,
        'Particulars',
        output.fyLabels,
        [
          ['Opening Gross Block', ...output.depreciationSchedule.map((d) => money(d.openingGrossBlock))],
          ['Additions', ...output.depreciationSchedule.map((d) => money(d.additions))],
          ['Closing Gross Block', ...output.depreciationSchedule.map((d) => money(d.closingGrossBlock))],
          ['Depreciation for Year', ...output.depreciationSchedule.map((d) => money(d.totalDepreciation))],
          ['**Closing Net Fixed Assets**', ...output.depreciationSchedule.map((d) => `**${money(d.closingNetBlock)}**`)],
        ]
      );
    }

    if (ch.sectionKey === 'financial_projections') {
      pushMatrix(
        `Projected Profit & Loss Account (${scaleLabel})`,
        'Particulars',
        output.fyLabels,
        [
          ['Revenue from Operations', ...output.projectedPL.map((y) => money(y.revenueFromOperations))],
          ['Other Income', ...output.projectedPL.map((y) => money(y.otherIncome))],
          ['**Total Income**', ...output.projectedPL.map((y) => `**${money(y.totalIncome)}**`)],
          ['Direct Costs / Purchases', ...output.projectedPL.map((y) => money(y.directCosts))],
          ['**Gross Profit**', ...output.projectedPL.map((y) => `**${money(y.grossProfit)}**`)],
          ['Employee Expenses', ...output.projectedPL.map((y) => money(y.employeeExpenses))],
          ['Other Operating Expenses', ...output.projectedPL.map((y) => money(y.otherOperatingExpenses))],
          ['**EBITDA**', ...output.projectedPL.map((y) => `**${money(y.ebitda)}**`)],
          ['Depreciation', ...output.projectedPL.map((y) => money(y.depreciation))],
          ['Pre-operative Amortisation', ...output.projectedPL.map((y) => money(y.preliminaryAmortisation))],
          ['Finance Costs (TL + WC)', ...output.projectedPL.map((y) => money(y.totalFinanceCosts))],
          ['Profit Before Tax (PBT)', ...output.projectedPL.map((y) => money(y.pbt))],
          ['Estimated Income Tax', ...output.projectedPL.map((y) => money(y.incomeTax))],
          ['**Profit After Tax (PAT)**', ...output.projectedPL.map((y) => `**${money(y.pat)}**`)],
        ]
      );

      pushMatrix(
        `Projected Balance Sheet — Equity & Liabilities (${scaleLabel})`,
        'Particulars',
        output.fyLabels,
        [
          [equityLabel, ...output.projectedBS.map((y) => money(y.shareCapital + y.additionalCapitalCumulative))],
          ['Reserves & Surplus', ...output.projectedBS.map((y) => money(y.reservesAndSurplus))],
          ['**Total Equity**', ...output.projectedBS.map((y) => `**${money(y.totalEquity)}**`)],
          ['Term Loans', ...output.projectedBS.map((y) => money(y.termLoansClosing))],
          ['Unsecured Loans', ...output.projectedBS.map((y) => money(y.unsecuredLoans))],
          ['Working Capital Borrowings', ...output.projectedBS.map((y) => money(y.workingCapitalBorrowings))],
          ['Trade Creditors', ...output.projectedBS.map((y) => money(y.tradeCreditors))],
          ['**Total Equity & Liabilities**', ...output.projectedBS.map((y) => `**${money(y.totalEquityAndLiabilities)}**`)],
        ]
      );

      pushMatrix(
        `Projected Balance Sheet — Assets (${scaleLabel})`,
        'Particulars',
        output.fyLabels,
        [
          ['Gross Fixed Assets', ...output.projectedBS.map((y) => money(y.grossFixedAssets))],
          ['Less: Accumulated Depreciation', ...output.projectedBS.map((y) => money(y.accumulatedDepreciation))],
          ['**Net Fixed Assets**', ...output.projectedBS.map((y) => `**${money(y.netFixedAssets)}**`)],
          ['Inventory', ...output.projectedBS.map((y) => money(y.inventory))],
          ['Trade Receivables', ...output.projectedBS.map((y) => money(y.tradeReceivables))],
          ['Cash & Bank Balances', ...output.projectedBS.map((y) => money(y.cashAndBank))],
          ['**Total Assets**', ...output.projectedBS.map((y) => `**${money(y.totalAssets)}**`)],
          ['Reconciliation Check (Assets - E&L)', ...output.projectedBS.map((y) => money(y.difference))],
        ]
      );
    }

    if (ch.sectionKey === 'dscr_analysis') {
      pushMatrix(
        `DSCR Analysis (${scaleLabel})`,
        'Metric',
        output.fyLabels,
        [
          ['Profit After Tax (PAT)', ...output.dscrSchedule.map((d) => money(d.pat))],
          ['Add: Depreciation', ...output.dscrSchedule.map((d) => money(d.depreciation))],
          ['Add: Interest on Term Loans', ...output.dscrSchedule.map((d) => money(d.interestOnTermLoans))],
          ['**Cash Accrual Available (A)**', ...output.dscrSchedule.map((d) => `**${money(d.cashAccrualAvailable)}**`)],
          ['Total Debt Service (B)', ...output.dscrSchedule.map((d) => money(d.totalDebtService))],
          [`**Annual DSCR (Avg: ${formatDSCR(output.averageDSCR)})**`, ...output.dscrSchedule.map((d) => `**${formatDSCR(d.dscr)}**`)],
        ]
      );
    }
  });

  lines.push(`---`);
  lines.push('');
  lines.push(`### Disclaimer & Basis of Preparation`);
  lines.push('');
  lines.push(settings.disclaimerText || '');
  lines.push('');
  lines.push(`*${settings.footerText || 'Prepared strictly from applicant-supplied information.'}*`);
  lines.push('');
  lines.push(`Generated offline by ArthaReport on ${new Date().toISOString().slice(0, 10)}.`);

  return lines.join('\n');
}

export function generateProjectHTML(
  project: ProjectReportData,
  output: ProjectionOutput,
  settings: AppSettings,
  themeId?: string
): string {
  const theme = resolveReportTheme(themeId);
  const scale = settings.defaultCurrencyScale || 'LAKHS';
  const scaleLabel = getScaleLabel(scale);
  const money = (v: number) => formatINR(v, { scale, showParensForNegative: true });
  const isCompany = ['PRIVATE_LIMITED', 'PUBLIC_LIMITED', 'OPC'].includes(project.constitution);
  const equityLabel = isCompany ? 'Share Capital' : 'Capital Account';

  const tableHtml = (
    title: string,
    headers: string[],
    rows: Array<{ cells: string[]; variant?: 'sub' | 'total' }>
  ) => `
    <div class="tbl-wrap">
      <h4>${escapeHtml(title)}</h4>
      <table>
        <thead>
          <tr>${headers.map((h, i) => `<th class="${i === 0 ? 'left' : 'right'}">${escapeHtml(h)}</th>`).join('')}</tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) =>
                `<tr class="${r.variant ? `row-${r.variant}` : ''}">${r.cells
                  .map((c, i) => `<td class="${i === 0 ? 'left' : 'right num'}">${escapeHtml(c)}</td>`)
                  .join('')}</tr>`
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;

  const activeChapters = [...project.narratives].filter((c) => c.included).sort((a, b) => a.sortOrder - b.sortOrder);

  const chapterBlocks = activeChapters
    .map((ch, idx) => {
      const extras: string[] = [];

      if (ch.sectionKey === 'project_cost') {
        extras.push(
          tableHtml(
            `Project Cost (${scaleLabel})`,
            ['Category', 'Particulars', 'Amount'],
            [
              ...project.projectCosts.map((c) => ({
                cells: [c.category.replace(/_/g, ' '), c.description || c.subCategory, money(c.amount)],
              })),
              { cells: ['Total', 'Total Project Cost', money(output.totalProjectCost)], variant: 'total' },
            ]
          )
        );
      }

      if (ch.sectionKey === 'means_of_finance') {
        extras.push(
          tableHtml(
            `Means of Finance (${scaleLabel})`,
            ['Source', 'Status', 'Amount'],
            [
              ...project.financeSources.map((f) => ({
                cells: [`${f.sourceType.replace(/_/g, ' ')} — ${f.description}`, f.status, money(f.amount)],
              })),
              { cells: ['Total', 'Assured Means of Finance', money(output.totalAssuredMeansOfFinance)], variant: 'total' },
            ]
          )
        );
      }

      if (ch.sectionKey === 'financial_projections') {
        extras.push(
          tableHtml(
            `Projected Profit & Loss Account (${scaleLabel})`,
            ['Particulars', ...output.fyLabels],
            [
              { cells: ['Revenue from Operations', ...output.projectedPL.map((y) => money(y.revenueFromOperations))] },
              { cells: ['Other Income', ...output.projectedPL.map((y) => money(y.otherIncome))] },
              { cells: ['Total Income', ...output.projectedPL.map((y) => money(y.totalIncome))], variant: 'sub' },
              { cells: ['Direct Costs / Purchases', ...output.projectedPL.map((y) => money(y.directCosts))] },
              { cells: ['Gross Profit', ...output.projectedPL.map((y) => money(y.grossProfit))], variant: 'sub' },
              { cells: ['Employee Expenses', ...output.projectedPL.map((y) => money(y.employeeExpenses))] },
              { cells: ['Other Operating Expenses', ...output.projectedPL.map((y) => money(y.otherOperatingExpenses))] },
              { cells: ['EBITDA', ...output.projectedPL.map((y) => money(y.ebitda))], variant: 'sub' },
              { cells: ['Depreciation', ...output.projectedPL.map((y) => money(y.depreciation))] },
              { cells: ['Finance Costs (TL + WC)', ...output.projectedPL.map((y) => money(y.totalFinanceCosts))] },
              { cells: ['Profit Before Tax (PBT)', ...output.projectedPL.map((y) => money(y.pbt))] },
              { cells: ['Estimated Income Tax', ...output.projectedPL.map((y) => money(y.incomeTax))] },
              { cells: ['Profit After Tax (PAT)', ...output.projectedPL.map((y) => money(y.pat))], variant: 'total' },
            ]
          )
        );
        extras.push(
          tableHtml(
            `Projected Balance Sheet — Equity & Liabilities (${scaleLabel})`,
            ['Particulars', ...output.fyLabels],
            [
              { cells: [equityLabel, ...output.projectedBS.map((y) => money(y.shareCapital + y.additionalCapitalCumulative))] },
              { cells: ['Reserves & Surplus', ...output.projectedBS.map((y) => money(y.reservesAndSurplus))] },
              { cells: ['Total Equity', ...output.projectedBS.map((y) => money(y.totalEquity))], variant: 'sub' },
              { cells: ['Term Loans', ...output.projectedBS.map((y) => money(y.termLoansClosing))] },
              { cells: ['Working Capital Borrowings', ...output.projectedBS.map((y) => money(y.workingCapitalBorrowings))] },
              { cells: ['Trade Creditors', ...output.projectedBS.map((y) => money(y.tradeCreditors))] },
              { cells: ['Total Equity & Liabilities', ...output.projectedBS.map((y) => money(y.totalEquityAndLiabilities))], variant: 'total' },
            ]
          )
        );
        extras.push(
          tableHtml(
            `Projected Balance Sheet — Assets (${scaleLabel})`,
            ['Particulars', ...output.fyLabels],
            [
              { cells: ['Gross Fixed Assets', ...output.projectedBS.map((y) => money(y.grossFixedAssets))] },
              { cells: ['Less: Accumulated Depreciation', ...output.projectedBS.map((y) => money(y.accumulatedDepreciation))] },
              { cells: ['Net Fixed Assets', ...output.projectedBS.map((y) => money(y.netFixedAssets))], variant: 'sub' },
              { cells: ['Inventory', ...output.projectedBS.map((y) => money(y.inventory))] },
              { cells: ['Trade Receivables', ...output.projectedBS.map((y) => money(y.tradeReceivables))] },
              { cells: ['Cash & Bank Balances', ...output.projectedBS.map((y) => money(y.cashAndBank))] },
              { cells: ['Total Assets', ...output.projectedBS.map((y) => money(y.totalAssets))], variant: 'total' },
              { cells: ['Check (Assets − E&L)', ...output.projectedBS.map((y) => money(y.difference))], variant: 'sub' },
            ]
          )
        );
      }

      if (ch.sectionKey === 'dscr_analysis') {
        extras.push(
          tableHtml(
            `DSCR Analysis (${scaleLabel})`,
            ['Metric', ...output.fyLabels],
            [
              { cells: ['Profit After Tax (PAT)', ...output.dscrSchedule.map((d) => money(d.pat))] },
              { cells: ['Add: Depreciation', ...output.dscrSchedule.map((d) => money(d.depreciation))] },
              { cells: ['Add: Interest on Term Loans', ...output.dscrSchedule.map((d) => money(d.interestOnTermLoans))] },
              { cells: ['Cash Accrual Available (A)', ...output.dscrSchedule.map((d) => money(d.cashAccrualAvailable))], variant: 'sub' },
              { cells: ['Total Debt Service (B)', ...output.dscrSchedule.map((d) => money(d.totalDebtService))] },
              { cells: [`Annual DSCR (Avg: ${formatDSCR(output.averageDSCR)})`, ...output.dscrSchedule.map((d) => formatDSCR(d.dscr))], variant: 'total' },
            ]
          )
        );
      }

      return `
        <section>
          <h3>${idx + 1}. ${escapeHtml(ch.title)}</h3>
          ${ch.content ? `<p class="narrative">${escapeHtml(ch.content)}</p>` : ''}
          ${extras.join('\n')}
        </section>
      `;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(project.title || 'Project Report')} — ${escapeHtml(project.business.name || '')}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px 16px; background: #F3F5F4; color: #111B2B; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.55; }
    .sheet { max-width: 860px; margin: 0 auto; background: #ffffff; border: 1px solid #CBD5E1; border-top: 5px solid ${theme.accent}; padding: 48px; }
    .kicker { font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; font-weight: 700; color: ${theme.accent}; margin: 0; }
    h1 { font-family: Georgia, "Times New Roman", serif; font-size: 28px; margin: 10px 0 4px; color: #111B2B; }
    .biz { font-size: 16px; color: #475569; margin: 0 0 24px; }
    .meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px 24px; border-top: 1px solid #E2E6EC; border-bottom: 1px solid #E2E6EC; padding: 14px 0; font-size: 12px; }
    .meta dt { color: #64748B; font-size: 11px; }
    .meta dd { margin: 2px 0 0; font-weight: 600; color: #111B2B; }
    section { margin-top: 28px; }
    h3 { font-family: Georgia, "Times New Roman", serif; font-size: 16px; color: ${theme.accent}; border-bottom: 1px solid ${theme.accent}; padding-bottom: 4px; margin: 0 0 10px; }
    h4 { font-size: 12px; color: ${theme.accent}; margin: 14px 0 6px; }
    .narrative { white-space: pre-line; font-size: 12.5px; color: #1E293B; margin: 0 0 10px; }
    .tbl-wrap { overflow-x: auto; margin-top: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th, td { border: 1px solid #CBD5E1; padding: 6px 8px; }
    thead th { background: ${theme.headerBg}; color: #ffffff; font-weight: 600; }
    .left { text-align: left; }
    .right { text-align: right; }
    .num { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .row-sub td { background: ${theme.subBg}; font-weight: 600; }
    .row-total td { background: ${theme.totalBg}; font-weight: 700; }
    .disclaimer { margin-top: 32px; background: #F8FAFC; border: 1px solid #CBD5E1; padding: 14px 16px; font-size: 11.5px; color: #475569; }
    .sign { margin-top: 28px; display: flex; justify-content: space-between; align-items: flex-end; font-size: 12px; }
    .sign-line { border-top: 1px solid #111B2B; padding-top: 4px; margin-top: 36px; min-width: 180px; }
    @media print { body { background: #fff; padding: 0; } .sheet { border: none; padding: 20px; } }
  </style>
</head>
<body>
  <article class="sheet">
    <p class="kicker">${escapeHtml(settings.coverSubtitle || 'Bank Loan Project Report')}</p>
    <h1>${escapeHtml(project.title)}</h1>
    <p class="biz">${escapeHtml(project.business.name)}</p>
    <dl class="meta">
      <div><dt>Constitution</dt><dd>${escapeHtml(CONSTITUTION_LABELS[project.constitution])}</dd></div>
      <div><dt>Sector</dt><dd>${escapeHtml(SECTOR_TEMPLATES[project.businessCategory]?.label || project.businessCategory)}</dd></div>
      <div><dt>Proposal</dt><dd>${escapeHtml(project.proposalNatures.map((n) => PROPOSAL_NATURE_LABELS[n]).join(', '))}</dd></div>
      <div><dt>Location</dt><dd>${escapeHtml(project.projectLocation || '—')}</dd></div>
      <div><dt>Projection Window</dt><dd>${escapeHtml(`${output.fyLabels[0]} to ${output.fyLabels[output.fyLabels.length - 1]}`)}</dd></div>
      <div><dt>Display Scale</dt><dd>${escapeHtml(scaleLabel)}</dd></div>
    </dl>
    ${chapterBlocks}
    <div class="disclaimer">
      <strong>Disclaimer &amp; Basis of Preparation</strong>
      <p style="margin:6px 0 0">${escapeHtml(settings.disclaimerText)}</p>
    </div>
    <div class="sign">
      <div>
        <p style="margin:0">For <strong>${escapeHtml(settings.firmName || settings.consultantName || 'Preparing Professional')}</strong></p>
        <div class="sign-line">Signature &amp; Name</div>
        ${settings.consultantName ? `<div>${escapeHtml(settings.consultantName)}</div>` : ''}
        ${settings.registrationDetails ? `<div style="color:#64748B;font-size:11px">${escapeHtml(settings.registrationDetails)}</div>` : ''}
      </div>
      <div style="color:#64748B;font-size:11px">${escapeHtml(settings.footerText || '')}</div>
    </div>
  </article>
</body>
</html>`;
}
