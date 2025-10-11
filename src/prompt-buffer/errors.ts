export class PromptBufferValidationError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(`Validation failed: ${errors.join(", ")}`);
    this.name = "PromptBufferValidationError";
    this.errors = errors;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PromptBufferCapacityError extends Error {
  readonly currentLength: number;
  readonly maxBufferLength: number;

  constructor(currentLength: number, maxBufferLength: number) {
    super(
      `Buffer capacity exceeded: ${currentLength} prompts (max: ${maxBufferLength})`
    );
    this.name = "PromptBufferCapacityError";
    this.currentLength = currentLength;
    this.maxBufferLength = maxBufferLength;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PromptBufferOutputLimitError extends Error {
  readonly attemptedLength: number;
  readonly maxOutputLength: number;

  constructor(attemptedLength: number, maxOutputLength: number) {
    super(
      `Output length exceeds limit: ${attemptedLength} characters (max: ${maxOutputLength})`
    );
    this.name = "PromptBufferOutputLimitError";
    this.attemptedLength = attemptedLength;
    this.maxOutputLength = maxOutputLength;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PromptBufferStateError extends Error {
  readonly state: "active" | "aborted" | "terminated";

  constructor(state: "active" | "aborted" | "terminated", message: string) {
    super(`Invalid operation in ${state} state: ${message}`);
    this.name = "PromptBufferStateError";
    this.state = state;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PromptBufferAbortError extends Error {
  readonly reason?: unknown;

  constructor(reason?: unknown) {
    super(`Operation aborted: ${reason || "no reason provided"}`);
    this.name = "PromptBufferAbortError";
    this.reason = reason;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
