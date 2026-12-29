export class StorageError extends Error {
  readonly operation: string;
  readonly originalError: unknown;

  constructor(operation: string, message: string, originalError?: unknown) {
    super(`${operation}: ${message}`);
    this.name = 'StorageError';
    this.operation = operation;
    this.originalError = originalError;
  }
}
