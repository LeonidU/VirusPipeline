// frontend/src/report/main.tsx
// Entry point of the standalone HTML report (built by vite.report.config.ts).
import React from 'react';
import ReactDOM from 'react-dom/client';
import { ReportApp } from './ReportApp';
import type { ReportData } from './types';
import '../styles/globals.css';
import '../styles/variables.css';
import './report.css';

// Split so the literal never appears in the bundled JS — the platform replaces the
// first occurrence of it in the template, which must be the JSON block in the body.
const PLACEHOLDER = ['__PANDORA_REPORT_', 'DATA__'].join('');

function readReportData(): ReportData | null {
  const el = document.getElementById('pandora-report-data');
  const raw = el?.textContent?.trim() ?? '';
  if (!raw || raw === PLACEHOLDER) return null;
  try {
    return JSON.parse(raw) as ReportData;
  } catch (e) {
    console.error('Report data is not valid JSON', e);
    return null;
  }
}

const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
const data = readReportData();

root.render(
  <React.StrictMode>
    {data ? (
      <ReportApp data={data} />
    ) : (
      <div className="max-w-xl mx-auto mt-24 p-6 bg-white rounded-lg shadow text-gray-700">
        <h1 className="text-xl font-semibold mb-2">Pandora report template</h1>
        <p className="text-sm">
          This file contains no report data. Generate a report from the Results page of the
          platform (“Make Report”) — the platform fills this template with the data of one run.
        </p>
      </div>
    )}
  </React.StrictMode>,
);
