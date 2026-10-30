// frontend/src/report/sections/Methods.tsx — auto-generated Methods paragraph + provenance details
import React from 'react';
import { useReport } from '../context';
import { Section, KV } from '../ui';
import { flagLabel } from './keys';

export const Methods: React.FC = () => {
  const { data, t } = useReport();
  const p = (data.job.parameters ?? {}) as Record<string, unknown>;
  const v = data.variants;
  const g = data.generation;
  const hostUsed = !!(data.results.hostRemoval && Object.keys(data.results.hostRemoval).length);

  const text = t('report.methods.text', {
    host: hostUsed ? t('report.methods.hostClause') : '',
    spades: String(p.spades_mode ?? 'rnaviral'),
    minlen: String(p.contig_len_filter ?? 200),
    rule: data.tiers?.rule_version ?? '–',
    caller: v.available ? (v.caller ?? '–') : '–',
    mindepth: String(v.thresholds?.min_depth ?? '–'),
    minaf: String(v.thresholds?.min_af ?? '–'),
    consaf: String(v.thresholds?.consensus_af ?? '–'),
    model: g.model ?? '–',
    prompt: g.prompt_version,
  });

  const thr = data.findings?.thresholds ?? {};
  const trace = data.execution_trace ?? [];

  return (
    <Section id="methods" title={t('report.methods.title')}>
      <p className="text-sm text-gray-800 leading-relaxed mb-4">{text}</p>

      <div className="grid md:grid-cols-2 gap-6 text-sm">
        <div>
          <h4 className="font-semibold text-gray-700 mb-1">{t('report.methods.toolsRun')}</h4>
          <div className="font-mono text-xs text-gray-700">{(data.tools_run ?? []).join(', ') || '–'}</div>

          <h4 className="font-semibold text-gray-700 mt-4 mb-1">{t('report.methods.source')}</h4>
          <KV rows={[
            ['bucket', <span className="font-mono text-xs">{data.source.bucket}</span>],
            ['folder', <span className="font-mono text-xs">{data.source.folder}</span>],
            ...(data.source.lca_path ? [['lca', <span className="font-mono text-xs">{data.source.lca_path}</span>] as [string, React.ReactNode]] : []),
            [t('report.ai.model'), <span className="font-mono text-xs">{g.model ?? '–'}{g.llm_endpoint_host ? ` @ ${g.llm_endpoint_host}` : ''}</span>],
            [t('report.ai.prompt'), <span className="font-mono text-xs">{g.prompt_version}</span>],
            [t('report.ai.inputHash'), <span className="font-mono text-xs break-all">{g.input_sha256 ?? '–'}</span>],
          ]} />

          {!!v.files?.length && (
            <>
              <h4 className="font-semibold text-gray-700 mt-4 mb-1">{t('report.methods.files')}</h4>
              <ul className="font-mono text-xs text-gray-600 list-disc pl-5">{v.files.map((f) => <li key={f}>{f}</li>)}</ul>
            </>
          )}
        </div>

        <div>
          <h4 className="font-semibold text-gray-700 mb-1">{t('report.methods.thresholds')}</h4>
          <KV rows={Object.entries(thr).map(([k, val]) => [k.replace(/_/g, ' '), <span className="font-mono text-xs">{String(val)}</span>])} />
          {data.findings?.global_flags?.length ? (
            <div className="mt-3 text-xs text-gray-600">
              {data.findings.global_flags.map((f) => <div key={f}>• {flagLabel(t, f)}</div>)}
            </div>
          ) : null}
        </div>
      </div>

      {trace.length > 0 && (
        <details className="mt-4 text-xs">
          <summary className="cursor-pointer text-gray-600">{t('report.methods.trace')} ({trace.length})</summary>
          <div className="overflow-x-auto mt-2">
            <table className="min-w-full font-mono">
              <thead><tr className="bg-gray-50 text-left">{Object.keys(trace[0]).map((k) => <th key={k} className="px-2 py-1">{k}</th>)}</tr></thead>
              <tbody className="divide-y divide-gray-100">
                {trace.map((row, i) => (
                  <tr key={i}>{Object.keys(trace[0]).map((k) => <td key={k} className="px-2 py-1 whitespace-nowrap">{row[k]}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <p className="text-xs text-gray-400 mt-6">{t('report.footer')}</p>
    </Section>
  );
};
