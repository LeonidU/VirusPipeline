// frontend/src/report/buildReport.ts
// Browser side of "Make Report": ask the backend for tiers/variants/findings/LLM
// analysis, merge with the results already on screen, inject the JSON into the
// report template (dist/report.html, built by vite.report.config.ts) and hand the
// finished self-contained HTML to the user as a download.

import {
  parseCoverageFromResults, parseHostRemovalFromResults, type VeraPipelineResults,
} from '../utils/veraResults';
import type { ReportData, ReportServerPayload, ReportLang } from './types';

const PLACEHOLDER = '__PANDORA_REPORT_DATA__';

export interface ReportConfig {
  reports_on: boolean;
  llm_configured: boolean;
  llm_endpoint_host?: string | null;
  llm_model?: string | null;
  prompt_version: string;
}

export async function fetchReportConfig(apiBase: string): Promise<ReportConfig | null> {
  try {
    const res = await fetch(`${apiBase}/api/v1/reports/config`);
    if (!res.ok) return null;
    return (await res.json()) as ReportConfig;
  } catch {
    return null;
  }
}

export async function fetchServerPayload(
  apiBase: string,
  bucket: string,
  folder: string,
  language: ReportLang,
): Promise<ReportServerPayload> {
  const res = await fetch(`${apiBase}/api/v1/reports/${encodeURIComponent(bucket)}/${encodeURIComponent(folder)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language, with_llm: true }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(typeof err.detail === 'string' ? err.detail : `HTTP ${res.status}`);
  }
  return (await res.json()) as ReportServerPayload;
}

export async function fetchTemplate(): Promise<string> {
  // Same origin as the app: nginx serves dist/report.html as a static file.
  const res = await fetch('/report.html', { cache: 'no-cache' });
  if (!res.ok) throw new Error(`report.html: HTTP ${res.status}`);
  const html = await res.text();
  if (!html.includes(PLACEHOLDER)) throw new Error('report.html has no data placeholder');
  return html;
}

export function assembleReportData(
  server: ReportServerPayload,
  results: VeraPipelineResults,
  resultsJson: Record<string, unknown> | null,
  source: { bucket: string; folder: string; lca_path?: string | null },
): ReportData {
  // The server re-parses the full results archive; it may know coverage / host
  // removal the page's (older) results.json did not have.
  const serverJson = server.results_json ?? null;
  const coverage = results.coverage ?? (serverJson ? parseCoverageFromResults(serverJson) : undefined);
  const merged: VeraPipelineResults = {
    ...results,
    coverage,
    hostRemoval: results.hostRemoval ?? (serverJson ? parseHostRemovalFromResults(serverJson) : undefined),
    lcaResults: slimLca(results.lcaResults, coverage),
  };
  const { results_json: _drop, ...rest } = server;
  void _drop;
  return { schema_version: 1, ...rest, results: merged, results_json: serverJson ?? resultsJson, source };
}

// "NODE_3_length_5771_cov_3.98[_frame=1_begin=..]" -> "NODE_3" (same key as ContigCoveragePlot)
const contigKey = (id: string): string => {
  const m = id.match(/^(NODE_\d+)(?:_|$)/);
  return m ? m[1] : id.split('_frame')[0];
};

/**
 * The page's LCA table can hold one row per ORF (tens of thousands, mostly
 * unclassified). The report only needs the rows that colour the coverage plot:
 * classified rows, plus any row of a contig that has coverage data.
 */
export function slimLca(entries: VeraPipelineResults['lcaResults'], coverage: VeraPipelineResults['coverage']) {
  const covered = new Set<string>();
  for (const rows of Object.values(coverage ?? {})) for (const c of rows) covered.add(contigKey(c.contig));
  return entries.filter((e) => (e.taxId && e.taxId !== 0) || covered.has(contigKey(e.sequenceId)));
}

/** Embed the JSON safely inside <script type="application/json"> (no "</script>" or U+2028/9 surprises). */
export function embedJson(template: string, data: ReportData): string {
  const json = JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  // String.replace() treats "$" in the replacement specially — use a function.
  return template.replace(PLACEHOLDER, () => json);
}

export function downloadHtml(filename: string, html: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The whole flow. Returns the server payload so the caller can show LLM warnings. */
export async function makeReport(opts: {
  apiBase: string;
  bucket: string;
  folder: string;
  language: ReportLang;
  results: VeraPipelineResults;
  resultsJson: Record<string, unknown> | null;
  lcaPath?: string | null;
}): Promise<ReportServerPayload> {
  const [server, template] = await Promise.all([
    fetchServerPayload(opts.apiBase, opts.bucket, opts.folder, opts.language),
    fetchTemplate(),
  ]);
  const data = assembleReportData(server, opts.results, opts.resultsJson, {
    bucket: opts.bucket, folder: opts.folder, lca_path: opts.lcaPath ?? null,
  });
  downloadHtml(`pandora_report_${opts.folder}.html`, embedJson(template, data));
  return server;
}
