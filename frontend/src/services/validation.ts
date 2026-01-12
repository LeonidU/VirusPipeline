// frontend/src/services/validation.ts
import { PipelineParameters } from '../types/pipeline';

export const validators = {
  isValidFastaFile(file: File): boolean {
    return file.name.endsWith('.fasta') || file.name.endsWith('.fa');
  },

  isValidFastqFile(file: File): boolean {
    return file.name.endsWith('.fastq') || file.name.endsWith('.fq');
  },

  isValidSequenceFile(file: File): boolean {
    return this.isValidFastaFile(file) || this.isValidFastqFile(file);
  },

  validatePipelineParameters(params: PipelineParameters): string[] {
    const errors: string[] = [];

    if (params.qualityThreshold !== undefined) {
      if (params.qualityThreshold < 0 || params.qualityThreshold > 100) {
        errors.push('Quality threshold must be between 0 and 100');
      }
    }

    if (params.minimumCoverage !== undefined) {
      if (params.minimumCoverage < 0 || params.minimumCoverage > 100) {
        errors.push('Minimum coverage must be between 0 and 100');
      }
    }

    return errors;
  },

  validateTaskId(taskId: string): boolean {
    // Support both formats:
    // - JOB-XXXXXXXXXXXX (12 hex characters) - from backend
    // - TASK-XXXXXXXXX (9 alphanumeric characters) - legacy/mock format
    const jobIdPattern = /^JOB-[A-F0-9]{12}$/i;
    const taskIdPattern = /^TASK-[A-Z0-9]{9}$/i;
    return jobIdPattern.test(taskId) || taskIdPattern.test(taskId);
  },

  validateFileSize(file: File, maxSizeMB: number = 500): boolean {
    const maxSizeBytes = maxSizeMB * 1024 * 1024;
    return file.size <= maxSizeBytes;
  },

  getFileExtension(filename: string): string {
    const parts = filename.split('.');
    return parts.length > 1 ? `.${parts[parts.length - 1]}` : '';
  },

  validateEmail(email: string): boolean {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  },

  validateUrl(url: string): boolean {
    try {
      new URL(url);
      return true;
    } catch {
      return false;
    }
  },

  sanitizeInput(input: string): string {
    return input.trim().replace(/[<>]/g, '');
  },

  isValidJSON(str: string): boolean {
    try {
      JSON.parse(str);
      return true;
    } catch {
      return false;
    }
  }
};
