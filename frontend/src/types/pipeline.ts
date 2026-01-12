// frontend/src/types/pipeline.ts
export interface Pipeline {
  id: string;
  name: string;
  type: 'virus_analysis' | 'data_processing' | 'ml' | 'etl';
  parameters: PipelineParameters;
  status: PipelineStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface PipelineParameters {
  qualityThreshold?: number;
  minimumCoverage?: number;
  analysisType?: 'full' | 'quick' | 'deep';
  inputFile?: File;
  [key: string]: any;
}

export type PipelineStatus = 'draft' | 'submitted' | 'queued' | 'processing' | 'completed' | 'error';
