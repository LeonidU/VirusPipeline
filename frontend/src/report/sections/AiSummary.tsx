// frontend/src/report/sections/AiSummary.tsx — the LLM interpretation, clearly labelled
import React from 'react';
import { Bot, AlertTriangle } from 'lucide-react';
import { useReport } from '../context';
import { Section, Badge, DIVERGENCE_COLORS } from '../ui';
import { divKey } from './keys';

const CONF_COLOR: Record<'high' | 'medium' | 'low', string> = {
  high: '#15803d', medium: '#d97706', low: '#9ca3af',
};

export const AiSummary: React.FC = () => {
  const { data, t } = useReport();
  const a = data.analysis;
  const g = data.generation;

  const provenance = (
    <div className="text-xs text-gray-500 text-right">
      {g.model && <div>{t('report.ai.model')}: <span className="font-mono">{g.model}</span></div>}
      <div>{t('report.ai.prompt')}: <span className="font-mono">{g.prompt_version}</span></div>
      {g.input_sha256 && (
        <div title={g.input_sha256}>{t('report.ai.inputHash')}: <span className="font-mono">{g.input_sha256.slice(0, 12)}…</span></div>
      )}
    </div>
  );

  return (
    <Section id="summary" title={t('report.ai.title')} aside={provenance}>
      <div className="flex items-start gap-2 p-3 mb-4 rounded bg-amber-50 border border-amber-200 text-amber-900 text-sm">
        <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
        <span>{t('report.ai.disclaimer')}</span>
      </div>

      {!a ? (
        <div className="flex items-start gap-2 text-gray-600 text-sm">
          <Bot className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            {t('report.ai.unavailable')}
            {data.analysis_error && <div className="font-mono text-xs text-gray-400 mt-1">{data.analysis_error}</div>}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          <p className="text-gray-900 leading-relaxed">{a.summary}</p>

          {a.viruses.length > 0 && (
            <div>
              <h3 className="font-semibold text-gray-800 mb-2">{t('report.ai.viruses')}</h3>
              <div className="space-y-3">
                {a.viruses.map((v, i) => (
                  <div key={i} className="border border-gray-200 rounded p-3">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium italic">{v.name}</span>
                      {v.reference && <span className="font-mono text-xs text-gray-500">{v.reference}</span>}
                      {v.divergence_class && (
                        <Badge color={DIVERGENCE_COLORS[v.divergence_class]}>
                          {t(divKey(v.divergence_class))}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-gray-800 mt-1">{v.assessment}</p>
                    <Evidence items={v.evidence} />
                  </div>
                ))}
              </div>
            </div>
          )}

          {a.key_findings.length > 0 && (
            <div>
              <h3 className="font-semibold text-gray-800 mb-2">{t('report.ai.keyFindings')}</h3>
              <ol className="list-decimal pl-5 space-y-2 text-sm">
                {a.key_findings.map((k, i) => (
                  <li key={i}>
                    <span className="text-gray-900">{k.text}</span>
                    {k.confidence && (
                      <span className="ml-2">
                        <Badge color={CONF_COLOR[k.confidence]}>{t('report.ai.confidence')}: {k.confidence}</Badge>
                      </span>
                    )}
                    <Evidence items={k.evidence} />
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-6">
            {a.caveats.length > 0 && (
              <div>
                <h3 className="font-semibold text-gray-800 mb-2">{t('report.ai.caveats')}</h3>
                <ul className="list-disc pl-5 text-sm text-gray-800 space-y-1">
                  {a.caveats.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
            )}
            {a.suggested_followup.length > 0 && (
              <div>
                <h3 className="font-semibold text-gray-800 mb-2">{t('report.ai.followup')}</h3>
                <ul className="list-disc pl-5 text-sm text-gray-800 space-y-1">
                  {a.suggested_followup.map((c, i) => <li key={i}>{c}</li>)}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </Section>
  );
};

const Evidence: React.FC<{ items: string[] }> = ({ items }) => {
  const { t } = useReport();
  if (!items?.length) return null;
  return (
    <div className="mt-1 text-xs text-gray-500">
      <span className="uppercase tracking-wide">{t('report.ai.evidence')}:</span>{' '}
      {items.map((e, i) => (
        <span key={i} className="inline-block bg-gray-100 rounded px-1.5 py-0.5 mr-1 mb-1 font-mono">{e}</span>
      ))}
    </div>
  );
};
