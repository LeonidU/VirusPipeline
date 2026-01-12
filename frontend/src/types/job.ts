// frontend/src/types/job.ts
export interface Job {
  taskId: string;
  pipelineId: string;
  status: JobStatus;
  progress: number;
  message: string;
  startTime?: Date;
  endTime?: Date;
  results?: JobResults;
}

export type JobStatus = 'queued' | 'processing' | 'completed' | 'error' | 'cancelled';

export interface JobResults {
  taskId: string;
  viruses: VirusResult[];
  phylogeneticData: PhylogeneticData;
  metadata?: {
    processingTime: number;
    sequencesAnalyzed: number;
    timestamp: Date;
  };
}

export interface VirusResult {
  species: string;
  confidence: number;
  coverage: number;
  mutations: number;
  genomeLength?: number;
  accessionNumber?: string;
}

export interface PhylogeneticData {
  nodes: string[];
  edges: PhylogeneticEdge[];
}

export interface PhylogeneticEdge {
  from: string;
  to: string;
  distance: number;
}
