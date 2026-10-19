// frontend/src/services/api.ts
/**
 * API service for Pipeline System backend.
 *
 * In production, nginx proxies /api/* to the backend, so we use
 * a relative URL.  No hardcoded IPs or hostnames needed.
 */

import axiosInstance from './axiosClient';
import { uploadFileChunked, UploadOptions } from './upload';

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
  /** Part size used by the chunked upload API, bytes */
  chunkSize: number;
  allowedExtensions: string[];
}

export async function getUploadLimits(): Promise<UploadLimits> {
  const response = await axiosInstance.get('/pipeline/limits');
  const d = response.data;
  return {
    maxUploadSize: d.max_upload_size,
    maxUploadSizeHuman: d.max_upload_size_human,
    chunkSize: d.chunk_size,
    allowedExtensions: d.allowed_extensions,
  };
}
// ============================================================
// Pipeline Functions
// ============================================================

/** Role of an uploaded file in a submission. */
export type SubmitRole = 'single' | 'R1' | 'R2';

export interface SubmitFileRef {
  upload_id: string;
  role: SubmitRole;
}

/**
 * Submit a pipeline job over files already uploaded through the chunked
 * upload API (see services/upload.ts). Plain JSON — no file bytes here.
 */
export async function submitPipelineUploaded(
  files: SubmitFileRef[],
  parameters: PipelineParameters = {}
): Promise<SubmitResponse> {
  const { pipeline_type, priority, ...rest } = parameters;
  const response = await axiosInstance.post('/pipeline/submit', {
    files,
    parameters: rest,
    pipeline_type: pipeline_type || (files.length > 1 ? 'virus_annotation' : 'virus_identification'),
    priority: priority || 2,
  });

  // Handle wrapped response format
  if (response.data.success && response.data.data) {
    return response.data.data;
  }
  return response.data;
}

/**
 * Upload one file in chunks, then submit it.
 * `opts.onProgress` reports upload bytes; `opts.signal` cancels the upload.
 */
export async function submitPipeline(
  file: File,
  parameters: PipelineParameters = {},
  opts: UploadOptions = {}
): Promise<SubmitResponse> {
  const uploadId = await uploadFileChunked(file, opts);
  return submitPipelineUploaded([{ upload_id: uploadId, role: 'single' }], parameters);
}

/**
 * Upload paired-end FASTQ files (R1 + R2) in chunks, then submit them.
 * Files go up one after the other; `onProgress` covers both (total = R1 + R2).
 */
export async function submitPipelinePaired(
  fileR1: File,
  fileR2: File,
  parameters: PipelineParameters = {},
  opts: UploadOptions = {}
): Promise<SubmitResponse> {
  const total = fileR1.size + fileR2.size;
  const r1Id = await uploadFileChunked(fileR1, {
    ...opts,
    onProgress: (p) => opts.onProgress?.({ loaded: p.loaded, total }),
  });
  const r2Id = await uploadFileChunked(fileR2, {
    ...opts,
    onProgress: (p) => opts.onProgress?.({ loaded: fileR1.size + p.loaded, total }),
  });
  return submitPipelineUploaded(
    [{ upload_id: r1Id, role: 'R1' }, { upload_id: r2Id, role: 'R2' }],
    parameters
  );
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
  submitPipelineUploaded,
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
