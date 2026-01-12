// frontend/src/hooks/usePipeline.ts
import { useState, useCallback } from 'react';
import api from '../services/api';
import { PipelineParameters } from '../types/pipeline';
import { SubmitPipelineResponse } from '../types/api';

export const usePipeline = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);

  const submitPipeline = useCallback(async (
    file: File,
    parameters: PipelineParameters
  ): Promise<SubmitPipelineResponse | null> => {
    setLoading(true);
    setError(null);
    
    try {
      const response = await api.submitPipeline(file, parameters);
      setTaskId(response.taskId);
      return response;
    } catch (err: any) {
      setError(err.message || 'Failed to submit pipeline');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const resetPipeline = useCallback(() => {
    setTaskId(null);
    setError(null);
  }, []);

  return {
    submitPipeline,
    resetPipeline,
    loading,
    error,
    taskId,
  };
};
