// frontend/src/services/api.ts
import axios from 'axios';
import {
  SubmitPipelineResponse,
  TaskStatusResponse,
  GetResultsResponse,
  ApiResponse,
  ApiError
} from '../types/api';
import { PipelineParameters } from '../types/pipeline';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000';

const apiClient = axios.create({
  baseURL: `${API_BASE_URL}/api/v1`,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor
apiClient.interceptors.request.use(
  (config) => {
    // Add auth token if available
    const token = localStorage.getItem('authToken');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor
apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    const apiError: ApiError = {
      code: error.response?.data?.code || 'UNKNOWN_ERROR',
      message: error.response?.data?.message || error.response?.data?.detail || 'An unexpected error occurred',
      details: error.response?.data?.details,
    };
    return Promise.reject(apiError);
  }
);

export const pipelineApi = {
  async submitPipeline(file: File, params: PipelineParameters): Promise<SubmitPipelineResponse> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('parameters', JSON.stringify(params));
    formData.append('pipeline_type', 'virus_identification');
    formData.append('priority', '2');

    const response = await apiClient.post<ApiResponse<SubmitPipelineResponse>>(
      '/pipeline/submit',
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      }
    );
    
    // Handle both wrapped and unwrapped responses
    if (response.data.data) {
      return response.data.data;
    }
    return response.data as unknown as SubmitPipelineResponse;
  },

  async getTaskStatus(taskId: string): Promise<TaskStatusResponse> {
    const response = await apiClient.get<ApiResponse<TaskStatusResponse>>(
      `/jobs/${taskId}/status`
    );
    
    if (response.data.data) {
      return response.data.data;
    }
    return response.data as unknown as TaskStatusResponse;
  },

  async getResults(taskId: string): Promise<GetResultsResponse> {
    const response = await apiClient.get<ApiResponse<GetResultsResponse>>(
      `/results/${taskId}`
    );
    
    if (response.data.data) {
      return response.data.data;
    }
    return response.data as unknown as GetResultsResponse;
  },

  async cancelTask(taskId: string): Promise<void> {
    await apiClient.post(`/jobs/${taskId}/cancel`);
  },

  async downloadResults(taskId: string, format: 'csv' | 'json' | 'pdf' = 'csv'): Promise<Blob> {
    const response = await apiClient.get(`/results/${taskId}/download`, {
      params: { format },
      responseType: 'blob',
    });
    return response.data;
  },
};

// Mock API for development (remove in production)
export const mockApi = {
  async submitPipeline(file: File, params: PipelineParameters): Promise<SubmitPipelineResponse> {
    await new Promise(resolve => setTimeout(resolve, 1000));
    return { 
      taskId: 'TASK-' + Math.random().toString(36).substr(2, 9).toUpperCase(),
      message: 'Pipeline submitted successfully'
    };
  },

  async getTaskStatus(taskId: string): Promise<TaskStatusResponse> {
    await new Promise(resolve => setTimeout(resolve, 500));
    const statuses = ['queued', 'processing', 'completed'] as const;
    const randomStatus = statuses[Math.floor(Math.random() * statuses.length)];
    return {
      taskId,
      status: randomStatus,
      progress: randomStatus === 'queued' ? 0 : randomStatus === 'processing' ? Math.floor(Math.random() * 90) + 10 : 100,
      message: randomStatus === 'queued' ? 'Task is in queue' : randomStatus === 'processing' ? 'Analyzing genome sequences...' : 'Analysis complete',
      sequencesProcessed: randomStatus === 'processing' ? Math.floor(Math.random() * 1000) : undefined,
      totalSequences: randomStatus === 'processing' ? 1000 : undefined,
    };
  },

  async getResults(taskId: string): Promise<GetResultsResponse> {
    await new Promise(resolve => setTimeout(resolve, 500));
    return {
      taskId,
      viruses: [
        { species: 'SARS-CoV-2', confidence: 98.5, coverage: 95.2, mutations: 12 },
        { species: 'Influenza A H1N1', confidence: 87.3, coverage: 89.1, mutations: 8 },
        { species: 'Human Rhinovirus', confidence: 76.2, coverage: 82.5, mutations: 5 },
        { species: 'Adenovirus Type 2', confidence: 65.8, coverage: 71.3, mutations: 3 },
      ],
      phylogeneticData: {
        nodes: ['Root', 'SARS-CoV-2', 'Influenza A', 'Rhinovirus', 'Adenovirus'],
        edges: [
          { from: 'Root', to: 'SARS-CoV-2', distance: 0.15 },
          { from: 'Root', to: 'Influenza A', distance: 0.23 },
          { from: 'Root', to: 'Rhinovirus', distance: 0.31 },
          { from: 'Root', to: 'Adenovirus', distance: 0.42 },
        ]
      }
    };
  },

  async downloadResults(taskId: string, format: 'csv' | 'json' | 'pdf' = 'csv'): Promise<Blob> {
    // Mock download - return a blob with sample data
    const sampleData = format === 'csv' 
      ? 'Species,Confidence,Coverage,Mutations\nSARS-CoV-2,98.5,95.2,12\n'
      : '{"taskId":"' + taskId + '","results":"sample"}';
    return new Blob([sampleData], { type: format === 'csv' ? 'text/csv' : 'application/json' });
  }
};

// Use real API - set to false to use mock
const useMockApi = false;
const api = useMockApi ? mockApi : pipelineApi;

export default api;
