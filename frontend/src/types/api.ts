// frontend/src/types/api.ts
/**
 * API response types for the pipeline system.
 */

/** One Nextflow process of the run, as reported by the worker. */
export type PipelineProcessStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface PipelineProcess {
  /** Name without the workflow prefix, e.g. "FASTP" or "VARIANT_CALLING:LOFREQ_CALL" */
  name: string;
  full_name?: string;
  /** tasks finished / tasks submitted (a process may run once per sample) */
  done: number;
  total: number;
  failed?: number;
  status: PipelineProcessStatus;
  /** last tag Nextflow printed, usually the sample name */
  tag?: string | null;
}

/**
 * Per-process breakdown behind the progress percentage
 * (progress = completed / total). `source` is "nextflow" once the pipeline
 * is running; before that the worker reports its own stage ("download" …).
 */
export interface ProgressDetail {
  source?: 'nextflow' | 'worker';
  stage?: string;
  completed?: number;
  total?: number;
  running?: string[];
  failed?: string[];
  processes?: PipelineProcess[];
}

export interface TaskStatusResponse {
  taskId?: string;
  job_id?: string;
  status: string;
  progress: number;
  message?: string;
  progress_detail?: ProgressDetail | null;
  error?: string;
  result?: any;
  stage?: string;
  sequencesProcessed?: number;
  totalSequences?: number;
  timeElapsed?: number;
  started_at?: string;
  completed_at?: string;
  created_at?: string;
}

export interface SubmitResponse {
  taskId: string;
  message: string;
  status: string;
}

export interface JobResult {
  taskId: string;
  status: string;
  pipelineType: string;
  result?: any;
  viruses?: VirusResult[];
  phylogeneticTree?: string;
  phylogeneticData?: PhylogeneticData;
  outputFiles?: string[];
  executionTime?: number;
  error?: string;
  outputPath?: string;
}

export interface VirusResult {
  virus_name?: string;
  virusName?: string;
  virus_id?: string;
  virusId?: string;
  taxonomy?: string;
  confidence?: number;
  coverage?: number;
  identity?: number;
  sequence_count?: number;
  sequenceCount?: number;
  additional_info?: Record<string, any>;
}

export interface PhylogeneticData {
  nodes: PhylogeneticNode[];
  edges: PhylogeneticEdge[];
  newick?: string;
}

export interface PhylogeneticNode {
  id: string;
  name: string;
  type?: string;
  metadata?: Record<string, any>;
}

export interface PhylogeneticEdge {
  source: string;
  target: string;
  distance?: number;
  support?: number;
}

export interface PipelineType {
  id: number;
  type: string;
  name: string;
  description?: string;
  version: string;
  queue_name?: string;
  max_concurrent_jobs?: number;
  max_execution_time?: number;
  is_active: boolean;
  default_config?: Record<string, any>;
  parameter_schema?: Record<string, any>;
}

export interface QueueStatus {
  running_jobs: number;
  queued_jobs: number;
  queue: QueuePosition[];
}

export interface QueuePosition {
  position: number;
  job_id: string;
  pipeline_type: string;
  priority: string;
  created_at?: string;
  estimated_wait?: number;
}

export interface JobStatistics {
  total_jobs: number;
  status_counts: Record<string, number>;
  currently_running: number;
  in_queue: number;
  average_execution_time_seconds: number;
  jobs_by_pipeline?: Record<string, number>;
  jobs_last_24h?: number;
  jobs_last_7d?: number;
}

export interface ApiError {
  detail: string;
  status_code?: number;
}

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
}
