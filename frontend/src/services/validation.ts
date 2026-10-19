// frontend/src/services/validation.ts
/**
 * Validation utilities for the pipeline system.
 */

// Allowed extensions for sequence files (including compressed)
const SEQUENCE_EXTENSIONS = [
  'fa', 'fasta', 'fq', 'fastq', 'fna', 'ffn', 'faa', 'frn',
  'gz', 'gzip', 'tgz', 'zip',
];

// Double extensions that are valid compressed sequence files
const VALID_DOUBLE_EXTENSIONS = [
  'fastq.gz', 'fasta.gz', 'fq.gz', 'fa.gz',
  'fna.gz', 'ffn.gz', 'faa.gz', 'frn.gz',
  'tar.gz',
];

// NOTE: there is deliberately no file-size constant here. The limit is
// configured once in the project-root .env (MAX_UPLOAD_SIZE) and the UI
// fetches it from GET /pipeline/limits — see hooks/useUploadLimits.ts.

/**
 * Validate a task/job ID format
 * Expected format: JOB-XXXXXXXXXXXX or TASK-XXXXXXXXXXXX
 */
export function validateTaskId(taskId: string): boolean {
  if (!taskId || typeof taskId !== 'string') {
    return false;
  }
  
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
 * Validate file extension for upload.
 * Handles double extensions like .fastq.gz and .tar.gz
 */
export function validateFileExtension(filename: string, allowedExtensions: string[]): boolean {
  if (!filename || typeof filename !== 'string') {
    return false;
  }

  const lower = filename.toLowerCase();

  // Check double extensions first (e.g. .fastq.gz, .tar.gz)
  for (const dext of VALID_DOUBLE_EXTENSIONS) {
    if (lower.endsWith('.' + dext)) {
      return true;
    }
  }

  // Fall back to single extension
  const extension = lower.split('.').pop();
  return extension ? allowedExtensions.includes(extension) : false;
}

/**
 * Validate file size against the server-provided limit (bytes).
 */
export function validateFileSize(fileSize: number, maxSizeBytes: number): boolean {
  return fileSize > 0 && fileSize <= maxSizeBytes;
}

/**
 * Check if file size is valid (alias)
 */
export function isValidFileSize(fileSize: number, maxSizeBytes: number): boolean {
  return validateFileSize(fileSize, maxSizeBytes);
}

/**
 * Validate FASTA/FASTQ file by filename (including compressed variants)
 */
export function validateSequenceFile(filenameOrFile: string | File): boolean {
  const filename = filenameOrFile instanceof File ? filenameOrFile.name : filenameOrFile;
  return validateFileExtension(filename, SEQUENCE_EXTENSIONS);
}

/**
 * Check if sequence file is valid (alias used by components)
 */
export function isValidSequenceFile(filenameOrFile: string | File): boolean {
  return validateSequenceFile(filenameOrFile);
}

/**
 * Validate a File object for sequence upload.
 * `maxSizeBytes` / `maxSizeHuman` come from GET /pipeline/limits.
 */
export function validateSequenceFileObject(
  file: File,
  maxSizeBytes: number,
  maxSizeHuman: string,
): { valid: boolean; error?: string } {
  if (!file) {
    return { valid: false, error: 'No file provided' };
  }
  
  if (!isValidSequenceFile(file.name)) {
    return { 
      valid: false, 
      error: `Invalid file type. Supported: FASTA, FASTQ (plain or gzip-compressed), .tar.gz, .zip`
    };
  }
  
  if (!isValidFileSize(file.size, maxSizeBytes)) {
    return {
      valid: false,
      error: `File too large. Maximum size: ${maxSizeHuman}`,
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
  VALID_DOUBLE_EXTENSIONS,
};

export default validators;
