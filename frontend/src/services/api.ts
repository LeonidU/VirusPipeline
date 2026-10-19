// frontend/src/services/api.ts
/**
 * API service for Pipeline System backend.
 *
 * In production, nginx proxies /api/* to the backend, so we use
 * a relative URL.  No hardcoded IPs or hostnames needed.
 */

import axios, { AxiosInstance } from 'axios';

// ── API Base URL ───────────────────────────────────────────────
// Priority:
//   1. VITE_API_URL env var (if set at build time)
//   2. Relative URL "/api/v1" (works with nginx proxy on any host)
function getApiBaseUrl(): string {
  // Build-time env var override
  if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL) {
    const url = import.meta.env.VITE_API_URL;
    // Ensure it ends with /api/v1
    return url.endsWith('/api/v1') ? url : `${url}/api/v1`;
  }

  // Dev server on port 3000 (Vite proxy handles /api)
  // Production nginx handles /api proxy
  // Both cases: use relative URL
  return '/api/v1';
}

const API_BASE_URL = getApiBaseUrl();

// Create axios instance
const axiosInstance: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000,
  headers: {
    'Content-Type': 'application/json',
  },
});

axiosInstance.interceptors.request.use((config) => {
  const token = localStorage.getItem('authToken');
  if (token) {
    config.headers = config.headers || {};
    (config.headers as any).Authorization = `Bearer ${token}`;
  }
  return config;
});

axiosInstance.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      localStorage.removeItem('authToken');
      localStorage.removeItem('user');
      window.location.reload();
    }
    return Promise.reject(error);
  }
);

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

export interface HostGenome {
  id: string;
  name: string;
  host_index: string;
  host_fasta: string | null;
  ready: boolean;
}

export async function getHostGenomes(): Promise<HostGenome[]> {
  const response = await axiosInstance.get('/pipeline/host-genomes');
  return response.data;
}

/**
 * Upload constraints, as configured on the server (MAX_UPLOAD_SIZE in the
 * project-root .env). The limit is per file: in paired-end mode R1 and R2
 * are each allowed up to maxUploadSize.
 */
export interface UploadLimits {
  /** Per-file limit in bytes */
  maxUploadSize: number;
  /** The same limit, formatted for display, e.g. "500 MB" */
  maxUploadSizeHuman: string;
  allowedExtensions: string[];
}

export async function getUploadLimits(): Promise<UploadLimits> {
  const response = await axiosInstance.get('/pipeline/limits');
  const d = response.data;
  return {
    maxUploadSize: d.max_upload_size,
    maxUploadSizeHuman: d.max_upload_size_human,
    allowedExtensions: d.allowed_extensions,
  };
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
    timeout: 120000,
  });

  // Handle wrapped response format
  if (response.data.success && response.data.data) {
    return response.data.data;
  }
  
  return response.data;
}

/**
 * Submit a pipeline job with paired-end FASTQ files (R1 + R2)
 */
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
    timeout: 120000,
  });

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

export async function getTaskStatus(taskId: string): Promise<TaskStatusResponse> {
  const response = await axiosInstance.get(`/jobs/${taskId}/status`);
  return {
    taskId: taskId,
    ...response.data
  };
}

export async function getJobStatus(jobId: string): Promise<TaskStatusResponse> {
  return getTaskStatus(jobId);
}

export async function getJob(jobId: string): Promise<any> {
  const response = await axiosInstance.get(`/jobs/${jobId}`);
  return response.data;
}

export async function cancelJob(jobId: string): Promise<any> {
  const response = await axiosInstance.post(`/jobs/${jobId}/cancel`);
  return response.data;
}

export async function cancelTask(taskId: string): Promise<any> {
  return cancelJob(taskId);
}

export async function listJobs(params?: {
  status?: string;
  pipeline_type?: string;
  limit?: number;
  offset?: number;
}): Promise<any> {
  const response = await axiosInstance.get('/jobs', { params });
  return response.data;
}

export async function getQueueStatus(): Promise<any> {
  const response = await axiosInstance.get('/jobs/queue/status');
  return response.data;
}

export async function getJobStatistics(): Promise<any> {
  const response = await axiosInstance.get('/jobs/statistics/summary');
  return response.data;
}

// ============================================================
// Results Functions
// ============================================================

export async function getResults(jobId: string): Promise<JobResult> {
  const response = await axiosInstance.get(`/results/${jobId}`);
  return response.data;
}

export async function getTaskResults(taskId: string): Promise<JobResult> {
  return getResults(taskId);
}

export async function getResultFiles(jobId: string): Promise<{ files: string[] }> {
  const response = await axiosInstance.get(`/results/${jobId}/files`);
  return response.data;
}

export async function downloadResultFile(jobId: string, filename: string): Promise<Blob> {
  const response = await axiosInstance.get(`/results/${jobId}/files/${filename}`, {
    responseType: 'blob',
  });
  return response.data;
}

export async function getJobLogs(jobId: string): Promise<{ job_id: string; logs: string | null }> {
  const response = await axiosInstance.get(`/results/${jobId}/logs`);
  return response.data;
}

// ============================================================
// Health Check
// ============================================================

export async function checkHealth(): Promise<any> {
  const response = await axiosInstance.get('/monitoring/health');
  return response.data;
}

// ============================================================
// API Object
// ============================================================

const api = {
  // Pipeline
  submitPipeline,
  submitPipelinePaired,
  getPipelineTypes,
  getUploadLimits,

  // Jobs/Tasks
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

export default api;
