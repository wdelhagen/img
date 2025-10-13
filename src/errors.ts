/**
 * Structured error classes for PromptBuffer operations
 * All error classes expose metadata properties to support error handling in callers
 */

/** Thrown for invalid configuration or prompt inputs */
export class PromptBufferValidationError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Validation failed: ${errors.join('; ')}`);
    this.name = 'PromptBufferValidationError';
    this.errors = errors;
  }
}

/** Thrown when adding prompt(s) would exceed maxBufferLength */
export class PromptBufferCapacityError extends Error {
  readonly currentLength: number;
  readonly maxBufferLength: number;

  constructor(currentLength: number, maxBufferLength: number) {
    super(`Buffer capacity exceeded: attempting ${currentLength} items, maximum is ${maxBufferLength}`);
    this.name = 'PromptBufferCapacityError';
    this.currentLength = currentLength;
    this.maxBufferLength = maxBufferLength;
  }
}

/** Thrown when prompt (serial) or concatenated batch exceeds maxOutputLength */
export class PromptBufferOutputLimitError extends Error {
  readonly attemptedLength: number;
  readonly maxOutputLength: number;

  constructor(attemptedLength: number, maxOutputLength: number) {
    super(`Output length limit exceeded: attempting ${attemptedLength} characters, maximum is ${maxOutputLength}`);
    this.name = 'PromptBufferOutputLimitError';
    this.attemptedLength = attemptedLength;
    this.maxOutputLength = maxOutputLength;
  }
}

/** Thrown when operations occur after abort/termination or multiple iterator requests */
export class PromptBufferStateError extends Error {
  readonly state: import('./types').PromptBufferState;

  constructor(state: import('./types').PromptBufferState, message?: string) {
    const defaultMessage = `Operation not allowed in ${state} state`;
    super(message || defaultMessage);
    this.name = 'PromptBufferStateError';
    this.state = state;
  }
}

/** Thrown to signal user-initiated aborts to awaiting consumers */
export class PromptBufferAbortError extends Error {
  readonly reason?: unknown;

  constructor(reason?: unknown) {
    super('PromptBuffer was aborted');
    this.name = 'PromptBufferAbortError';
    this.reason = reason;
  }
}