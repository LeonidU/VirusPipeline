// frontend/src/pages/JobMonitoring.tsx
import React, { useState, useEffect, useCallback } from 'react';
import { JobStatus } from '../components/monitoring/JobStatus';
import { ProgressBar } from '../components/monitoring/ProgressBar';
import { PipelineSteps } from '../components/monitoring/PipelineSteps';
import api from '../services/api';
import websocket from '../services/websocket';
import { validators } from '../services/validation';
import { TaskStatusResponse } from '../types/api';
import { useI18n } from '../i18n';
import { Search, Loader2 } from 'lucide-react';

interface JobMonitoringProps {
  globalTaskId?: string;
}

/** Backend statuses are lowercase enum values; the worker writes them in UPPERCASE. */
const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled', 'error']);
const isTerminal = (status?: string) => !!status && TERMINAL_STATUSES.has(status.toLowerCase());

const POLL_INTERVAL_MS = 3000;

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

const JobMonitoring: React.FC<JobMonitoringProps> = ({ globalTaskId }) => {
  const { t } = useI18n();
  const [taskId, setTaskId] = useState(globalTaskId || '');
  const [taskStatus, setTaskStatus] = useState<TaskStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const checkStatus = useCallback(async (id: string) => {
    if (!id) return;

    if (!validators.validateTaskId(id)) {
      setError(t('monitor.err.invalidId'));
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const status = await api.getTaskStatus(id);
      setTaskStatus(status);
      setPolling(!isTerminal(status.status));
    } catch (err: any) {
      setError(err.message || t('monitor.err.fetchFailed'));
      setPolling(false);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (globalTaskId) {
      setTaskId(globalTaskId);
      checkStatus(globalTaskId);
    }
  }, [globalTaskId, checkStatus]);

  // Poll while the job is not finished. The worker writes progress to the DB
  // on every Nextflow process event, so polling alone gives live updates.
  useEffect(() => {
    if (!polling || !taskId) return;
    const interval = setInterval(() => checkStatus(taskId), POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [polling, taskId, checkStatus]);

  // Tick once a second for the elapsed-time display while running.
  useEffect(() => {
    if (!polling) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [polling]);

  useEffect(() => {
    // WebSocket pushes (if the backend emits them) merge into the polled state.
    if (taskId && validators.validateTaskId(taskId)) {
      const handleStatusUpdate = (data: any) => {
        setTaskStatus((prev) => (prev ? { ...prev, ...data } : data));
        if (isTerminal(data?.status)) setPolling(false);
      };
      const handleProgressUpdate = (data: any) => {
        setTaskStatus((prev) => (prev ? { ...prev, progress: data.progress } : null));
      };
      websocket.connect(taskId);
      websocket.on('status_update', handleStatusUpdate);
      websocket.on('progress_update', handleProgressUpdate);

      return () => {
        websocket.off('status_update', handleStatusUpdate);
        websocket.off('progress_update', handleProgressUpdate);
        websocket.disconnect();
      };
    }
  }, [taskId]);

  const status = taskStatus?.status?.toLowerCase();
  const running = !!taskStatus && !isTerminal(status);
  const progressColor: 'green' | 'blue' | 'red' | 'yellow' =
    status === 'failed' || status === 'error' ? 'red' : status === 'completed' ? 'green' : 'blue';

  const startedAt = taskStatus?.started_at ? Date.parse(taskStatus.started_at) : NaN;
  const endedAt = taskStatus?.completed_at ? Date.parse(taskStatus.completed_at) : now;
  const elapsedSec = Number.isFinite(startedAt) ? Math.max(0, Math.floor((endedAt - startedAt) / 1000)) : null;

  const detail = taskStatus?.progress_detail;
  const stepsDone = detail?.completed;
  const stepsTotal = detail?.total;

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-12">
      <div className="max-w-3xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-6">{t('monitor.title')}</h2>

          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('monitor.enterId')}
              </label>
              <div className="flex space-x-2">
                <input
                  type="text"
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value.toUpperCase())}
                  onKeyDown={(e) => { if (e.key === 'Enter') checkStatus(taskId); }}
                  placeholder={t('monitor.idPlaceholder')}
                  className="flex-1 border border-gray-300 rounded px-4 py-2 focus:border-green-500 focus:outline-none"
                />
                <button
                  onClick={() => checkStatus(taskId)}
                  disabled={!taskId || loading}
                  aria-label={t('monitor.check')}
                  className={`px-6 py-2 rounded font-medium transition-colors ${
                    !taskId || loading
                      ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                      : 'bg-green-600 text-white hover:bg-green-700'
                  }`}
                >
                  {loading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Search className="w-5 h-5" />
                  )}
                </button>
              </div>
              {error && (
                <p className="mt-2 text-sm text-red-600">{error}</p>
              )}
            </div>

            {taskStatus && (
              <>
                <JobStatus
                  status={taskStatus.status}
                  message={taskStatus.message || ''}
                  progress={taskStatus.progress}
                />

                <div className="bg-gray-50 rounded-lg p-4 space-y-4">
                  <h3 className="font-medium text-gray-900">{t('monitor.progressDetails')}</h3>
                  <ProgressBar
                    progress={taskStatus.progress}
                    label={
                      stepsTotal
                        ? t('monitor.stepsProgress', { done: stepsDone ?? 0, total: stepsTotal })
                        : t('monitor.overallProgress')
                    }
                    color={progressColor}
                  />

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm">
                    <div>
                      <p className="text-gray-500">{t('monitor.stage')}</p>
                      <p className="font-medium break-words">
                        {detail?.running?.length
                          ? detail.running.join(', ')
                          : taskStatus.message || '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500">{t('monitor.stepsDone')}</p>
                      <p className="font-medium">
                        {stepsTotal ? `${stepsDone ?? 0} / ${stepsTotal}` : '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-gray-500">
                        {running ? t('monitor.timeElapsed') : t('monitor.duration')}
                      </p>
                      <p className="font-medium">
                        {elapsedSec !== null ? formatElapsed(elapsedSec) : '—'}
                      </p>
                    </div>
                  </div>

                  {taskStatus.error && (
                    <p className="text-sm text-red-700 bg-red-50 rounded p-3 break-words">
                      {taskStatus.error}
                    </p>
                  )}

                  {(running || detail?.source === 'nextflow') && (
                    <PipelineSteps detail={detail} />
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default JobMonitoring;
