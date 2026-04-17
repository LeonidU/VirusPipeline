// frontend/src/services/api.ts
/**
 * API service for Pipeline System backend.
 */

import axios, { AxiosInstance } from 'axios';

// API base URL
const API_BASE_URL = process.env.REACT_APP_API_URL || 'http://localhost:8000/api/v1';

// Create axios instance
const axiosInstance: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Types
export interface PipelineParameters {
  pipeline_type?: string;
  priority?: number;
  [key: string]: any;
}

export interface SubmitResponse {
  taskId: string;
  message: string;
  status: string;
}

export interface TaskStatusResponse {
  taskId?: string;
  job_id?: string;
  status: string;
  progress: number;
  message?: string;
  error?: string;
  result?: any;
  stage?: string;
  sequencesProcessed?: number;
  totalSequences?: number;
  timeElapsed?: number;
  started_at?: string;
  completed_at?: string;
}

export interface JobResult {
  taskId: string;
  status: string;
  pipelineType: string;
  result?: any;
  error?: string;
  executionTime?: number;
  outputPath?: string;
}

export interface PipelineType {
  id: number;
  type: string;
  name: string;
  description?: string;
  version: string;
  is_active: boolean;
}

// ============================================================
// Pipeline Functions
// ============================================================

/**
 * Submit a pipeline job with file upload
 */
export async function submitPipeline(
  file: File,
  parameters: PipelineParameters = {}
): Promise<SubmitResponse> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('parameters', JSON.stringify(parameters));
  formData.append('pipeline_type', parameters.pipeline_type || 'virus_identification');
  formData.append('priority', String(parameters.priority || 2));

  const response = await axiosInstance.post('/pipeline/submit', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });

  // Handle wrapped response format
  if (response.data.success && response.data.data) {
    return response.data.data;
  }
  
  return response.data;
}

/**
 * Get available pipeline types
 */
export async function getPipelineTypes(): Promise<PipelineType[]> {
  const response = await axiosInstance.get('/pipeline/types');
  return response.data;
}

// ============================================================
// Job/Task Status Functions
// ============================================================

/**
 * Get task status (alias for getJobStatus for frontend compatibility)
 */
export async function getTaskStatus(taskId: string): Promise<TaskStatusResponse> {
  const response = await axiosInstance.get(`/jobs/${taskId}/status`);
  
  // Normalize response to include taskId
  return {
    taskId: taskId,
    ...response.data
  };
}

/**
 * Get job status
 */
export async function getJobStatus(jobId: string): Promise<TaskStatusResponse> {
  return getTaskStatus(jobId);
}

/**
 * Get full job details
 */
export async function getJob(jobId: string): Promise<any> {
  const response = await axiosInstance.get(`/jobs/${jobId}`);
  return response.data;
}

/**
 * Cancel a job
 */
export async function cancelJob(jobId: string): Promise<any> {
  const response = await axiosInstance.post(`/jobs/${jobId}/cancel`);
  return response.data;
}

/**
 * Cancel a task (alias for cancelJob)
 */
export async function cancelTask(taskId: string): Promise<any> {
  return cancelJob(taskId);
}

/**
 * List jobs
 */
export async function listJobs(params?: {
  status?: string;
  pipeline_type?: string;
  limit?: number;
  offset?: number;
}): Promise<any> {
  const response = await axiosInstance.get('/jobs', { params });
  return response.data;
}

/**
 * Get queue status
 */
export async function getQueueStatus(): Promise<any> {
  const response = await axiosInstance.get('/jobs/queue/status');
  return response.data;
}

export async function submitPipelinePaired(
  fileR1: File,
  fileR2: File,
  parameters: PipelineParameters = {}
): Promise<SubmitResponse> {
  const formData = new FormData();
  formData.append('file', fileR1);
  formData.append('file_r2', fileR2);
  formData.append('parameters', JSON.stringify(parameters));
  formData.append('pipeline_type', parameters.pipeline_type || 'virus_annotation');
  formData.append('priority', String(parameters.priority || 2));

  const response = await axiosInstance.post('/pipeline/submit', formData, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  });

  if (response.data.success && response.data.data) {
    return response.data.data;
  }

  return response.data;
}


/**
 * Get job statistics
 */
export async function getJobStatistics(): Promise<any> {
  const response = await axiosInstance.get('/jobs/statistics/summary');
  return response.data;
}

// ============================================================
// Results Functions
// ============================================================

/**
 * Get job results
 */
export async function getResults(jobId: string): Promise<JobResult> {
  const response = await axiosInstance.get(`/results/${jobId}`);
  return response.data;
}

/**
 * Get task results (alias for getResults)
 */
export async function getTaskResults(taskId: string): Promise<JobResult> {
  return getResults(taskId);
}

/**
 * Get result files list
 */
export async function getResultFiles(jobId: string): Promise<{ files: string[] }> {
  const response = await axiosInstance.get(`/results/${jobId}/files`);
  return response.data;
}

/**
 * Download a result file
 */
export async function downloadResultFile(jobId: string, filename: string): Promise<Blob> {
  const response = await axiosInstance.get(`/results/${jobId}/files/${filename}`, {
    responseType: 'blob',
  });
  return response.data;
}

/**
 * Get job logs
 */
export async function getJobLogs(jobId: string): Promise<{ job_id: string; logs: string | null }> {
  const response = await axiosInstance.get(`/results/${jobId}/logs`);
  return response.data;
}

// ============================================================
// Health Check
// ============================================================

/**
 * Check API health
 */
export async function checkHealth(): Promise<any> {
  const response = await axiosInstance.get('/monitoring/health');
  return response.data;
}

// ============================================================
// API Object (for compatibility with different import styles)
// ============================================================

const api = {
  // Pipeline
  submitPipeline,
  submitPipelinePaired, 
  getPipelineTypes,
  
  // Jobs/Tasks - both naming conventions
  getTaskStatus,
  getJobStatus,
  getJob,
  cancelJob,
  cancelTask,
  listJobs,
  getQueueStatus,
  getJobStatistics,
  
  // Results
  getResults,
  getTaskResults,
  getResultFiles,
  downloadResultFile,
  getJobLogs,
  
  // Health
  checkHealth,
  
  // Raw axios instance for custom requests
  axios: axiosInstance,
};

// Default export
export default api;
