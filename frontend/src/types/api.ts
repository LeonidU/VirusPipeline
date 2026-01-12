// frontend/src/types/api.ts
export interface ApiResponse<T> {
  data: T;
  status: number;
  message?: string;
}

export interface ApiError {
  code: string;
  message: string;
  details?: any;
}

export interface SubmitPipelineRequest {
  file: File;
  parameters: PipelineParameters;
}

export interface SubmitPipelineResponse {
  taskId: string;
  message: string;
}

export interface TaskStatusRequest {
  taskId: string;
}

export interface TaskStatusResponse {
  taskId: string;
  status: JobStatus;
  progress: number;
  message: string;
  stage?: string;
  sequencesProcessed?: number;
  totalSequences?: number;
  timeElapsed?: number;
}

export interface GetResultsRequest {
  taskId: string;
}

export interface GetResultsResponse extends JobResults {}
