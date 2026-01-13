// frontend/src/services/validation.ts
/**
 * Validation utilities for the pipeline system.
 */

// Allowed extensions for sequence files
const SEQUENCE_EXTENSIONS = ['fa', 'fasta', 'fq', 'fastq', 'fna', 'ffn', 'faa', 'frn', 'gz'];

// Max file size (100MB)
const MAX_FILE_SIZE = 100 * 1024 * 1024;

/**
 * Validate a task/job ID format
 * Expected format: JOB-XXXXXXXXXXXX or TASK-XXXXXXXXXXXX
 */
export function validateTaskId(taskId: string): boolean {
  if (!taskId || typeof taskId !== 'string') {
    return false;
  }
  
  // Allow JOB-XXX or TASK-XXX formats
  const pattern = /^(JOB|TASK)-[A-Z0-9]{8,12}$/i;
  return pattern.test(taskId.trim());
}

/**
 * Check if task ID is valid (alias)
 */
export function isValidTaskId(taskId: string): boolean {
  return validateTaskId(taskId);
}

/**
 * Validate file extension for upload
 */
export function validateFileExtension(filename: string, allowedExtensions: string[]): boolean {
  if (!filename || typeof filename !== 'string') {
    return false;
  }
  
  const extension = filename.split('.').pop()?.toLowerCase();
  return extension ? allowedExtensions.includes(extension) : false;
}

/**
 * Validate file size
 */
export function validateFileSize(fileSize: number, maxSizeBytes: number = MAX_FILE_SIZE): boolean {
  return fileSize > 0 && fileSize <= maxSizeBytes;
}

/**
 * Check if file size is valid (alias)
 */
export function isValidFileSize(fileSize: number, maxSizeBytes: number = MAX_FILE_SIZE): boolean {
  return validateFileSize(fileSize, maxSizeBytes);
}

/**
 * Validate FASTA/FASTQ file by filename
 */
export function validateSequenceFile(filenameOrFile: string | File): boolean {
  // Handle File object
  if (filenameOrFile instanceof File) {
    return validateFileExtension(filenameOrFile.name, SEQUENCE_EXTENSIONS);
  }
  // Handle string filename
  return validateFileExtension(filenameOrFile, SEQUENCE_EXTENSIONS);
}

/**
 * Check if sequence file is valid (alias used by components)
 */
export function isValidSequenceFile(filenameOrFile: string | File): boolean {
  return validateSequenceFile(filenameOrFile);
}

/**
 * Validate a File object for sequence upload
 */
export function validateSequenceFileObject(file: File): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: 'No file provided' };
  }
  
  if (!isValidSequenceFile(file.name)) {
    return { 
      valid: false, 
      error: `Invalid file type. Allowed: ${SEQUENCE_EXTENSIONS.join(', ')}` 
    };
  }
  
  if (!isValidFileSize(file.size)) {
    return { 
      valid: false, 
      error: `File too large. Maximum size: ${MAX_FILE_SIZE / (1024 * 1024)}MB` 
    };
  }
  
  return { valid: true };
}

/**
 * Validate email format
 */
export function validateEmail(email: string): boolean {
  const pattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return pattern.test(email);
}

/**
 * Check if email is valid (alias)
 */
export function isValidEmail(email: string): boolean {
  return validateEmail(email);
}

/**
 * Validate JSON string
 */
export function validateJson(jsonString: string): boolean {
  try {
    JSON.parse(jsonString);
    return true;
  } catch {
    return false;
  }
}

/**
 * Check if JSON is valid (alias)
 */
export function isValidJson(jsonString: string): boolean {
  return validateJson(jsonString);
}

/**
 * Validate pipeline parameters
 */
export function validatePipelineParameters(params: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  if (params.minimumCoverage !== undefined) {
    if (typeof params.minimumCoverage !== 'number' || params.minimumCoverage < 0 || params.minimumCoverage > 100) {
      errors.push('Minimum coverage must be a number between 0 and 100');
    }
  }
  
  if (params.qualityThreshold !== undefined) {
    if (typeof params.qualityThreshold !== 'number' || params.qualityThreshold < 0 || params.qualityThreshold > 60) {
      errors.push('Quality threshold must be a number between 0 and 60');
    }
  }
  
  return {
    valid: errors.length === 0,
    errors
  };
}

// Export as object for compatibility with { validators } import
export const validators = {
  // validate* naming
  validateTaskId,
  validateFileExtension,
  validateFileSize,
  validateSequenceFile,
  validateSequenceFileObject,
  validateEmail,
  validateJson,
  validatePipelineParameters,
  
  // isValid* naming (aliases)
  isValidTaskId,
  isValidFileSize,
  isValidSequenceFile,
  isValidEmail,
  isValidJson,
  
  // Constants
  SEQUENCE_EXTENSIONS,
  MAX_FILE_SIZE,
};

export default validators;
