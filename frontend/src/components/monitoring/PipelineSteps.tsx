// frontend/src/components/monitoring/PipelineSteps.tsx
// Per-process breakdown of a running wf-vera job: one row per Nextflow
// process, in pipeline order, with its state and task counters.
import React from 'react';
import { CheckCircle2, Circle, Loader2, XCircle } from 'lucide-react';
import { ProgressDetail, PipelineProcess, PipelineProcessStatus } from '../../types/api';
import { useI18n } from '../../i18n';

interface PipelineStepsProps {
  detail: ProgressDetail | null | undefined;
}

const ICONS: Record<PipelineProcessStatus, React.ReactNode> = {
  completed: <CheckCircle2 className="w-4 h-4 text-green-600" />,
  running: <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />,
  failed: <XCircle className="w-4 h-4 text-red-600" />,
  pending: <Circle className="w-4 h-4 text-gray-300" />,
};

const ROW_CLASSES: Record<PipelineProcessStatus, string> = {
  completed: 'text-gray-700',
  running: 'text-blue-800 font-medium',
  failed: 'text-red-700 font-medium',
  pending: 'text-gray-400',
};

/** "VARIANT_CALLING:LOFREQ_CALL" → group "VARIANT_CALLING", step "LOFREQ_CALL" */
function splitName(name: string): { group: string | null; step: string } {
  const idx = name.lastIndexOf(':');
  if (idx < 0) return { group: null, step: name };
  return { group: name.slice(0, idx), step: name.slice(idx + 1) };
}

const StepRow: React.FC<{ p: PipelineProcess }> = ({ p }) => {
  const { group, step } = splitName(p.name);
  const showCounts = p.total > 0;
  return (
    <li className={`flex items-center gap-2 py-1 text-sm ${ROW_CLASSES[p.status] ?? ROW_CLASSES.pending}`}>
      <span className="shrink-0">{ICONS[p.status] ?? ICONS.pending}</span>
      <span className="truncate font-mono text-xs sm:text-sm" title={p.full_name || p.name}>
        {group && <span className="text-gray-400">{group}:</span>}
        {step}
      </span>
      {showCounts && (
        <span className="ml-auto shrink-0 tabular-nums text-xs text-gray-500">
          {p.done}/{p.total}
          {p.failed ? <span className="text-red-600"> ✘{p.failed}</span> : null}
        </span>
      )}
    </li>
  );
};

export const PipelineSteps: React.FC<PipelineStepsProps> = ({ detail }) => {
  const { t } = useI18n();

  if (!detail) return null;

  const processes = detail.processes ?? [];
  if (detail.source !== 'nextflow' || processes.length === 0) {
    // Worker-side stages before Nextflow prints its process table.
    return (
      <p className="text-sm text-gray-500 flex items-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        {t('monitor.steps.waiting')}
      </p>
    );
  }

  const completed = detail.completed ?? processes.filter((p) => p.status === 'completed').length;
  const total = detail.total ?? processes.length;

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <h4 className="text-sm font-medium text-gray-700">{t('monitor.steps.title')}</h4>
        <span className="text-xs text-gray-500">
          {t('monitor.steps.count', { done: completed, total })}
        </span>
      </div>
      <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 divide-y md:divide-y-0 divide-gray-100">
        {processes.map((p) => (
          <StepRow key={p.full_name || p.name} p={p} />
        ))}
      </ul>
      <p className="mt-3 text-xs text-gray-400">{t('monitor.steps.legend')}</p>
    </div>
  );
};

export default PipelineSteps;
