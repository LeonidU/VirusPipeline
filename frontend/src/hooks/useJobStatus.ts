// frontend/src/hooks/useJobStatus.ts
/**
 * React hook for tracking job status via WebSocket and REST API.
 * Provides real-time updates with automatic fallback to polling.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { webSocketService, JobUpdate } from '../services/websocket';
import { api } from '../services/api';

export interface JobStatus {
  job_id: string;
  status: string;
  progress: number;
  message?: string;
  error?: string;
  result?: any;
  started_at?: string;
  completed_at?: string;
}

interface UseJobStatusOptions {
  /** Enable polling as fallback (default: true) */
  enablePolling?: boolean;
  /** Polling interval in ms (default: 3000) */
  pollingInterval?: number;
  /** Enable WebSocket (default: true) */
  enableWebSocket?: boolean;
}

interface UseJobStatusResult {
  status: JobStatus | null;
  isLoading: boolean;
  error: string | null;
  isConnected: boolean;
  refetch: () => Promise<void>;
}

export function useJobStatus(
  jobId: string | null,
  options: UseJobStatusOptions = {}
): UseJobStatusResult {
  const {
    enablePolling = true,
    pollingInterval = 3000,
    enableWebSocket = true,
  } = options;

  const [status, setStatus] = useState<JobStatus | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  
  const pollingRef = useRef<NodeJS.Timeout | null>(null);
  const mountedRef = useRef(true);

  // Fetch status via REST API
  const fetchStatus = useCallback(async () => {
    if (!jobId) return;

    try {
      const response = await api.get(`/jobs/${jobId}/status`);
      
      if (mountedRef.current) {
        setStatus(response.data);
        setError(null);
        setIsLoading(false);

        // Stop polling if job is complete
        if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(response.data.status)) {
          if (pollingRef.current) {
            clearInterval(pollingRef.current);
            pollingRef.current = null;
          }
        }
      }
    } catch (err: any) {
      if (mountedRef.current) {
        const errorMsg = err.response?.data?.detail || err.message || 'Failed to fetch job status';
        setError(errorMsg);
        setIsLoading(false);
      }
    }
  }, [jobId]);

  // Handle WebSocket updates
  const handleWebSocketUpdate = useCallback((update: JobUpdate) => {
    if (update.type === 'connected') {
      setIsConnected(true);
      return;
    }

    if (update.type === 'job_update' && update.job_id === jobId) {
      setStatus((prev) => ({
        job_id: jobId!,
        status: update.status || prev?.status || 'unknown',
        progress: update.progress ?? prev?.progress ?? 0,
        message: update.message,
        error: update.error,
        result: update.result,
      }));
      setError(null);
      setIsLoading(false);

      // Stop polling if job is complete
      if (update.status && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(update.status)) {
        if (pollingRef.current) {
          clearInterval(pollingRef.current);
          pollingRef.current = null;
        }
      }
    }
  }, [jobId]);

  // Set up WebSocket connection
  useEffect(() => {
    if (!jobId || !enableWebSocket) return;

    webSocketService.connect(jobId, handleWebSocketUpdate);

    return () => {
      webSocketService.removeCallback(handleWebSocketUpdate);
    };
  }, [jobId, enableWebSocket, handleWebSocketUpdate]);

  // Set up polling (as fallback or primary if WebSocket disabled)
  useEffect(() => {
    if (!jobId) return;

    // Initial fetch
    fetchStatus();

    // Set up polling if enabled
    if (enablePolling) {
      pollingRef.current = setInterval(fetchStatus, pollingInterval);
    }

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [jobId, enablePolling, pollingInterval, fetchStatus]);

  // Cleanup on unmount
  useEffect(() => {
    mountedRef.current = true;
    
    return () => {
      mountedRef.current = false;
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
      }
      webSocketService.disconnect();
    };
  }, []);

  return {
    status,
    isLoading,
    error,
    isConnected,
    refetch: fetchStatus,
  };
}

export default useJobStatus;
