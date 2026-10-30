// frontend/src/report/sections/Header.tsx — title bar, provenance block, section navigation
import React from 'react';
import { Printer } from 'lucide-react';
import { LANGS, type Lang } from '../../i18n';
import { useReport } from '../context';
import { KV, fmtDate, fmtDuration } from '../ui';

const LANG_LABEL: Record<Lang, string> = { en: 'EN', ru: 'RU', zh: 'CH' };

export const NAV: { id: string; key: 'report.nav.summary' | 'report.nav.qc' | 'report.nav.classification' | 'report.nav.taxonomy' | 'report.nav.viruses' | 'report.nav.coverage' | 'report.nav.variants' | 'report.nav.novel' | 'report.nav.methods' }[] = [
  { id: 'summary', key: 'report.nav.summary' },
  { id: 'qc', key: 'report.nav.qc' },
  { id: 'classification', key: 'report.nav.classification' },
  { id: 'taxonomy', key: 'report.nav.taxonomy' },
  { id: 'viruses', key: 'report.nav.viruses' },
  { id: 'coverage', key: 'report.nav.coverage' },
  { id: 'variants', key: 'report.nav.variants' },
  { id: 'novel', key: 'report.nav.novel' },
  { id: 'methods', key: 'report.nav.methods' },
];

export const TopBar: React.FC = () => {
  const { data, t, lang, setLang } = useReport();
  return (
    <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-200 no-print">
      <div className="max-w-7xl mx-auto px-4 py-2 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="font-semibold text-gray-900 truncate">
            {t('report.title')} · <span className="font-mono text-sm">{data.job.job_id ?? data.source.folder}</span>
          </div>
          <nav className="flex flex-wrap gap-x-3 text-xs text-gray-600">
            {NAV.map((n) => (
              <a key={n.id} href={`#${n.id}`} className="hover:text-green-700">{t(n.key)}</a>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex rounded border border-gray-300 overflow-hidden text-xs" title={t('report.language')}>
            {LANGS.map((l) => (
              <button
                key={l}
                onClick={() => setLang(l)}
                className={`px-2 py-1 ${lang === l ? 'bg-green-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
              >
                {LANG_LABEL[l]}
              </button>
            ))}
          </div>
          <button
            onClick={() => window.print()}
            className="flex items-center gap-1 px-2 py-1 text-xs border border-gray-300 rounded hover:bg-gray-50"
          >
            <Printer className="w-3.5 h-3.5" /> {t('report.print')}
          </button>
        </div>
      </div>
    </header>
  );
};

export const TitleBlock: React.FC = () => {
  const { data, t, lang } = useReport();
  const j = data.job;
  const params = j.parameters ?? {};
  const paramRows = Object.entries(params).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object');
  return (
    <div className="report-section bg-white rounded-lg shadow p-6 mb-6">
      <div className="flex items-start justify-between gap-6 flex-wrap">
        <div>
          <div className="text-xs uppercase tracking-wide text-green-700 font-semibold">{t('report.subtitle')}</div>
          <h1 className="text-3xl font-bold text-gray-900 mt-1">{t('report.title')}</h1>
          <div className="text-sm text-gray-500 mt-1">
            {t('report.generatedAt')}: {fmtDate(data.generation.generated_at, lang)}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-10 gap-y-2">
          <KV rows={[
            [t('report.job'), <span className="font-mono">{j.job_id ?? data.source.folder}</span>],
            [t('report.samples'), (j.samples?.length ? j.samples.join(', ') : '–')],
            [t('report.submittedBy'), j.submitted_by ?? '–'],
            [t('report.pipeline'), `${j.pipeline_name ?? 'wf-vera'}${j.pipeline_version ? ` v${j.pipeline_version}` : ''}`],
          ]} />
          <KV rows={[
            [t('report.status'), j.status ?? '–'],
            [t('report.started'), fmtDate(j.started_at ?? j.created_at, lang)],
            [t('report.completed'), fmtDate(j.completed_at, lang)],
            [t('report.runtime'), fmtDuration(j.execution_time_seconds)],
          ]} />
        </div>
      </div>
      {(j.input_files?.length || paramRows.length) ? (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer text-gray-600 hover:text-gray-900">
            {t('report.inputFiles')} · {t('report.parameters')}
          </summary>
          <div className="grid md:grid-cols-2 gap-6 mt-3">
            {!!j.input_files?.length && (
              <div>
                <div className="font-medium text-gray-700 mb-1">{t('report.inputFiles')}</div>
                <ul className="font-mono text-xs text-gray-700 list-disc pl-5">
                  {j.input_files.map((f) => <li key={f}>{f}</li>)}
                </ul>
              </div>
            )}
            {!!paramRows.length && (
              <div>
                <div className="font-medium text-gray-700 mb-1">{t('report.parameters')}</div>
                <KV rows={paramRows.map(([k, v]) => [k, <span className="font-mono text-xs">{String(v)}</span>])} />
              </div>
            )}
          </div>
        </details>
      ) : null}
    </div>
  );
};
