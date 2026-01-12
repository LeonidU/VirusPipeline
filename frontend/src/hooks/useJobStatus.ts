// frontend/src/hooks/useJobStatus.ts
import { useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import { TaskStatusResponse } from '../types/api';
import { POLLING_INTERVALS } from '../utils/constants';

interface UseJobStatusOptions {
  pollingInterval?: number;
  autoStart?: boolean;
}

export const useJobStatus = (
  taskId: string | null,
  options: UseJobStatusOptions = {}
) => {
  const [status, setStatus] = useState<TaskStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPolling, setIsPolling] = useState(false);

  const fetchStatus = useCallback(async () => {
    if (!taskId) return null;

    setLoading(true);
    setError(null);
    
    try {
      const response = await api.getTaskStatus(taskId);
      setStatus(response);
      return response;
    } catch (err: any) {
      setError(err.message || 'Failed to fetch status');
      return null;
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  const startPolling = useCallback(() => {
    setIsPolling(true);
  }, []);

  const stopPolling = useCallback(() => {
    setIsPolling(false);
  }, []);

  useEffect(() => {
    if (taskId && options.autoStart !== false) {
      fetchStatus();
      startPolling();
    }

    return () => {
      stopPolling();
    };
  }, [taskId, fetchStatus, startPolling, stopPolling, options.autoStart]);

  useEffect(() => {
    let intervalId: NodeJS.Timeout;

    if (isPolling && taskId && status?.status !== 'completed' && status?.status !== 'error') {
      intervalId = setInterval(
        fetchStatus,
        options.pollingInterval || POLLING_INTERVALS.STATUS_CHECK
      );
    }

    return () => {
      if (intervalId) {
        clearInterval(intervalId);
      }
    };
  }, [isPolling, taskId, status, fetchStatus, options.pollingInterval]);

  return {
    status,
    loading,
    error,
    isPolling,
    refetch: fetchStatus,
    startPolling,
    stopPolling,
  };
};