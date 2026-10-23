// frontend/src/components/monitoring/JobStatus.tsx
import React from 'react';
import { Clock, Loader2, CheckCircle, AlertCircle, XCircle } from 'lucide-react';
import { useI18n } from '../../i18n';
import { TranslationKey } from '../../i18n/en';

interface JobStatusProps {
  /** Backend status value (any case): pending | queued | running | completed | failed | cancelled */
  status: string;
  message: string;
  progress: number;
}

type Kind = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';

/** Map the backend's status (and legacy frontend names) to a display kind. */
function kindOf(status: string): Kind {
  switch ((status || '').toLowerCase()) {
    case 'pending':
    case 'queued':
    case 'retrying':
      return 'queued';
    case 'running':
    case 'processing':
      return 'running';
    case 'completed':
      return 'completed';
    case 'failed':
    case 'error':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return 'unknown';
  }
}

const STYLES: Record<Kind, { text: string; bg: string; icon: React.ReactNode; label: TranslationKey }> = {
  queued: { text: 'text-yellow-600', bg: 'bg-yellow-50', icon: <Clock className="w-6 h-6" />, label: 'monitor.status.queued' },
  running: { text: 'text-blue-600', bg: 'bg-blue-50', icon: <Loader2 className="w-6 h-6 animate-spin" />, label: 'monitor.status.running' },
  completed: { text: 'text-green-600', bg: 'bg-green-50', icon: <CheckCircle className="w-6 h-6" />, label: 'monitor.status.completed' },
  failed: { text: 'text-red-600', bg: 'bg-red-50', icon: <AlertCircle className="w-6 h-6" />, label: 'monitor.status.failed' },
  cancelled: { text: 'text-gray-600', bg: 'bg-gray-50', icon: <XCircle className="w-6 h-6" />, label: 'monitor.status.cancelled' },
  unknown: { text: 'text-gray-600', bg: 'bg-gray-50', icon: <Clock className="w-6 h-6" />, label: 'monitor.status.unknown' },
};

export const JobStatus: React.FC<JobStatusProps> = ({ status, message, progress }) => {
  const { t } = useI18n();
  const s = STYLES[kindOf(status)];

  return (
    <div className={`rounded-lg p-4 ${s.bg}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3 min-w-0">
          <div className={s.text}>{s.icon}</div>
          <div className="min-w-0">
            <p className="font-semibold text-gray-900">
              {t('monitor.statusLabel')}: {t(s.label)}
            </p>
            {message && <p className="text-sm text-gray-600 break-words">{message}</p>}
          </div>
        </div>
        <div className="text-right shrink-0 pl-4">
          <p className="text-2xl font-bold text-gray-900">{progress}%</p>
          <p className="text-xs text-gray-500">{t('monitor.complete')}</p>
        </div>
      </div>
    </div>
  );
};

export default JobStatus;
