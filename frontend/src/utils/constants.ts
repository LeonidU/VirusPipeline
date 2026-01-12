// frontend/src/utils/constants.ts
// Сюда писать все будущие айдишники тасок

export const API_ENDPOINTS = {
  PIPELINE_SUBMIT: '/api/v1/pipeline/submit',
  JOB_STATUS: '/api/v1/jobs/:taskId/status',
  JOB_CANCEL: '/api/v1/jobs/:taskId/cancel',
  RESULTS: '/api/v1/results/:taskId',
  RESULTS_DOWNLOAD: '/api/v1/results/:taskId/download',
  HEALTH: '/api/v1/health',
};

export const TASK_STATUS = {
  QUEUED: 'queued',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  ERROR: 'error',
  CANCELLED: 'cancelled',
} as const;

export const PIPELINE_TYPES = {
  VIRUS_ANALYSIS: 'virus_analysis',
  DATA_PROCESSING: 'data_processing',
  MACHINE_LEARNING: 'ml',
  ETL: 'etl',
} as const;

export const FILE_EXTENSIONS = {
  FASTA: ['.fasta', '.fa'],
  FASTQ: ['.fastq', '.fq'],
};

export const POLLING_INTERVALS = {
  STATUS_CHECK: 2000, // 2 seconds
  PROGRESS_UPDATE: 1000, // 1 second
};

export const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500MB0