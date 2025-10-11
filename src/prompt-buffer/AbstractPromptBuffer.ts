import type {
  AbstractPromptBufferConfig,
  PromptBufferContents,
  PromptBufferItem,
  PromptBufferState,
  Logger,
  DataReadyResult,
  onYieldArgs,
} from "./types";
import {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferStateError,
  PromptBufferAbortError,
} from "./errors";

export abstract class AbstractPromptBuffer<T> {
  protected readonly _buffer: PromptBufferContents;
  protected readonly config: Readonly<AbstractPromptBufferConfig<T>>;
  protected readonly formatOutput: (content: string) => T;
  protected readonly logger: Logger;
  protected readonly onYield?: (args: onYieldArgs<T>) => void;

  protected lifecycleState: PromptBufferState;
  protected abortSignal?: AbortSignal;
  protected abortListener?: () => void;
  protected terminationError?: Error;

  private _generatorStarted: boolean;
  private generator: AsyncGenerator<T> | null;

  protected lastYieldCache: PromptBufferContents | null;

  private dataReadyPromise!: Promise<DataReadyResult> | null;
  private resolveDataReady!: ((value: DataReadyResult) => void) | null;

  private cleanupCompletePromise!: Promise<unknown> | null;
  private resolveCleanupComplete!: ((value: unknown) => void) | null;

  constructor(config: AbstractPromptBufferConfig<T>) {
    // Validate configuration
    const errors: string[] = [];

    if (typeof config.formatOutput !== "function") {
      errors.push("formatOutput must be function");
    }

    if (typeof config.maxOutputLength !== "number" || config.maxOutputLength <= 0) {
      errors.push("maxOutputLength must be positive number");
    }

    if (typeof config.maxBufferLength !== "number" || config.maxBufferLength <= 0) {
      errors.push("maxBufferLength must be positive number");
    }

    if (config.logger !== undefined) {
      if (
        typeof config.logger.debug !== "function" ||
        typeof config.logger.warn !== "function" ||
        typeof config.logger.error !== "function"
      ) {
        errors.push("logger must have debug, warn, and error methods");
      }
    }

    if (config.onYield !== undefined && typeof config.onYield !== "function") {
      errors.push("onYield must be function");
    }

    if (errors.length > 0) {
      throw new PromptBufferValidationError(errors);
    }

    // Store readonly copy of config
    this.config = Object.freeze({ ...config });

    // Extract and store formatOutput function
    this.formatOutput = config.formatOutput;

    // Initialize logger (no-op if not provided)
    this.logger = config.logger || {
      debug: () => {},
      warn: () => {},
      error: () => {},
    };

    // Extract and store onYield callback
    this.onYield = config.onYield;

    // Initialize buffer
    this._buffer = [];

    // Initialize lifecycle state
    this.lifecycleState = "active";

    // Initialize generator control
    this._generatorStarted = false;
    this.generator = null;

    // Initialize yield recovery cache
    this.lastYieldCache = null;

    // Setup initial data ready promise
    this._resetDataReadyPromise();

    // Setup cleanup complete promise
    let cleanupResolve: ((value: unknown) => void) | undefined;
    const cleanupPromise = new Promise<unknown>((resolve) => {
      cleanupResolve = resolve;
    });
    this.cleanupCompletePromise = cleanupPromise;
    this.resolveCleanupComplete = cleanupResolve!;

    // Initialize other properties
    this.abortSignal = undefined;
    this.abortListener = undefined;
    this.terminationError = undefined;
  }

  private _resetDataReadyPromise(): void {
    // Resolve current promise with true (data available)
    if (this.resolveDataReady) {
      this.resolveDataReady(true);
      this.logger.debug("Data available signal sent");
    }

    // Create new promise for next wait
    let resolve: ((value: DataReadyResult) => void) | undefined;
    const promise = new Promise<DataReadyResult>((res) => {
      resolve = res;
    });
    this.dataReadyPromise = promise;
    this.resolveDataReady = resolve!;
  }

  private _validateAndCoercePrompts(
    prompts: Array<{ prompt: string; id: string | number }>
  ): PromptBufferItem[] {
    const errors: string[] = [];
    const validatedPrompts: PromptBufferItem[] = [];

    for (let i = 0; i < prompts.length; i++) {
      const item = prompts[i];

      // Validate prompt
      if (typeof item.prompt !== "string" || !item.prompt.trim()) {
        errors.push(`prompts[${i}].prompt must be non-empty string`);
      }

      // Validate and coerce ID
      const idStr = String(item.id);
      if (!idStr) {
        errors.push(`prompts[${i}].id must not be empty`);
      }

      // Only add if no errors for this item
      if (errors.length === 0) {
        validatedPrompts.push({ prompt: item.prompt, id: idStr });
      }
    }

    if (errors.length > 0) {
      throw new PromptBufferValidationError(errors);
    }

    return validatedPrompts;
  }

  protected _addToBuffer(
    data: PromptBufferItem[],
    operation: "push" | "unshift"
  ): void {
    // Capture state BEFORE mutation
    const wasEmpty = this._buffer.length === 0;

    // Check capacity
    const newTotal = this._buffer.length + data.length;
    if (newTotal > this.config.maxBufferLength) {
      throw new PromptBufferCapacityError(newTotal, this.config.maxBufferLength);
    }

    // Validate output limits (delegates to concrete class)
    this._validateOutputLimit(data);

    // Mutate buffer
    if (operation === "push") {
      this._buffer.push(...data);
    } else {
      this._buffer.unshift(...data);
    }

    // CRITICAL: Only signal on empty → non-empty transition
    if (wasEmpty && this._buffer.length > 0) {
      this._resetDataReadyPromise();
    }
  }

  addPrompt(prompt: string, id: string | number): void {
    // Check state
    if (this.lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.lifecycleState,
        "Cannot add prompt after abort/termination"
      );
    }

    // Validate and coerce to PromptBufferItem array
    const validated = this._validateAndCoercePrompts([{ prompt, id }]);

    // Delegate to base class for capacity check, output validation, mutation, and signaling
    this._addToBuffer(validated, "push");
  }

  addPrompts(prompts: Array<{ prompt: string; id: string | number }>): void {
    // Check state
    if (this.lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.lifecycleState,
        "Cannot add prompts after abort/termination"
      );
    }

    // Validate array not empty
    if (!Array.isArray(prompts) || prompts.length === 0) {
      throw new PromptBufferValidationError(["prompts array must not be empty"]);
    }

    // Validate and coerce all prompts
    const validatedPrompts = this._validateAndCoercePrompts(prompts);

    // Delegate to base class for capacity check, output validation, mutation, and signaling
    this._addToBuffer(validatedPrompts, "push");
  }

  getBufferContents(): PromptBufferContents {
    return [...this._buffer];
  }

  getBufferLength(): number {
    return this._buffer.length;
  }

  clearBuffer(): PromptBufferContents {
    // Early return if buffer already empty
    if (this._buffer.length === 0) {
      return [];
    }

    // Copy buffer contents
    const contents = [...this._buffer];

    // Clear buffer
    this._buffer.length = 0;

    return contents;
  }

  onDataAvailable(): Promise<void> {
    // Check state
    if (this.lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.lifecycleState,
        "Cannot call onDataAvailable after abort/termination"
      );
    }

    // If buffer already has content, resolve immediately
    if (this._buffer.length > 0) {
      return Promise.resolve();
    }

    // Wrap internal promise (never rejects) and transform to external API (rejects on error)
    return this.dataReadyPromise!.then((result) => {
      if (result instanceof Error) {
        // Internal promise resolved with error - external API must reject
        return Promise.reject(result);
      }
      // Internal promise resolved with true - data available
      return;
    });
  }

  getState(): PromptBufferState {
    return this.lifecycleState;
  }

  restoreLastYield(): boolean {
    // Check state
    if (this.lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.lifecycleState,
        "Cannot restore yield after abort/termination"
      );
    }

    // Nothing to restore if never yielded
    if (this.lastYieldCache === null) {
      return false;
    }

    // Check if cached items are already in buffer (at front)
    // Compare IDs in order from front of buffer
    const cacheIds = this.lastYieldCache.map((item) => item.id);
    const bufferFrontIds = this._buffer
      .slice(0, cacheIds.length)
      .map((item) => item.id);

    // If all cached IDs match buffer front in order, items already restored
    if (
      cacheIds.length === bufferFrontIds.length &&
      cacheIds.every((id, idx) => id === bufferFrontIds[idx])
    ) {
      return true;
    }

    // Delegate to base class for capacity check, output validation, mutation, and signaling
    this._addToBuffer(this.lastYieldCache, "unshift");

    return true;
  }

  dispose(): void {
    // If generator running, trigger cleanup via .return()
    if (this.generator && this.lifecycleState === "active") {
      // Transition state immediately
      this.lifecycleState = "aborted";
      // Resolve dataReadyPromise to wake up generator
      if (this.resolveDataReady) {
        this.resolveDataReady(new PromptBufferAbortError(this.abortSignal?.reason));
        this.resolveDataReady = null;
      }
      this.generator.return(undefined as any);
    } else {
      // Iterator never started or already terminated
      this.performCleanup();
    }
  }

  onCleanupComplete(): Promise<unknown> {
    // If iterator never started, resolve immediately (no cleanup needed)
    if (!this._generatorStarted) {
      return Promise.resolve(undefined);
    }

    return this.cleanupCompletePromise!;
  }

  [Symbol.asyncIterator](signal?: AbortSignal): AsyncIterableIterator<T> {
    // Check can only start once
    if (this._generatorStarted) {
      throw new PromptBufferStateError(
        this.lifecycleState,
        "Iterator already started"
      );
    }

    this._generatorStarted = true;

    // Create and store generator
    this.generator = this.createGenerator(signal);
    this.abortSignal = signal;

    // Register abort event listener
    if (signal) {
      if (signal.aborted) {
        // Pre-aborted: immediately trigger cleanup
        // Transition state immediately
        this.lifecycleState = "aborted";
        // Resolve dataReadyPromise to wake up generator
        if (this.resolveDataReady) {
          this.resolveDataReady(new PromptBufferAbortError(signal.reason));
          this.resolveDataReady = null;
        }
        this.generator.return(undefined as any).then(() => {
          // After return completes, check if cleanup happened
          if (this.resolveCleanupComplete) {
            this.performCleanup();
          }
        });
      } else {
        // Register listener for future abort
        this.abortListener = () => {
          // Transition state immediately
          if (this.lifecycleState === "active") {
            this.lifecycleState = "aborted";
          }
          // Resolve dataReadyPromise to wake up generator
          if (this.resolveDataReady) {
            this.resolveDataReady(new PromptBufferAbortError(this.abortSignal?.reason));
            this.resolveDataReady = null;
          }
          // Call return() on generator - this may or may not execute the finally block
          // depending on whether the generator has started executing
          this.generator?.return(undefined as any).then(() => {
            // After return completes, check if cleanup happened
            // If resolveCleanupComplete is still set, performCleanup wasn't called
            // (this can happen if generator never started executing)
            if (this.resolveCleanupComplete) {
              this.performCleanup();
            }
          });
        };
        signal.addEventListener("abort", this.abortListener);
      }
    }

    // Return a wrapper that intercepts .return() calls
    const self = this;
    return {
      next: () => this.generator!.next(),
      return: (value?: any) => {
        // Transition state immediately
        if (self.lifecycleState === "active") {
          self.lifecycleState = "aborted";
        }
        // Resolve dataReadyPromise to wake up generator
        if (self.resolveDataReady) {
          self.resolveDataReady(new PromptBufferAbortError(self.abortSignal?.reason));
          self.resolveDataReady = null;
        }
        const returnPromise = self.generator!.return(value);
        // Ensure cleanup happens even if generator never started
        returnPromise.then(() => {
          if (self.resolveCleanupComplete) {
            self.performCleanup();
          }
        });
        return returnPromise;
      },
      throw: (e?: any) => {
        // Resolve dataReadyPromise to wake up generator so it can receive the error
        // Don't transition state here - the generator's catch block will do that
        if (self.resolveDataReady) {
          self.resolveDataReady(true); // Resolve with true to wake it up
          self.resolveDataReady = null;
        }
        const throwPromise = this.generator!.throw(e);
        // If generator hasn't started, .throw() won't execute the catch block
        // We need to handle state transition manually in that case
        throwPromise.catch(() => {
          // Error was thrown - if state is still active, transition to terminated
          // (This can happen if generator never started)
          if (self.lifecycleState === "active") {
            self.lifecycleState = "terminated";
            self.terminationError = e;
            // Call performCleanup to resolve promises
            self.performCleanup();
          }
        });
        return throwPromise;
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };
  }

  private async *createGenerator(signal?: AbortSignal): AsyncGenerator<T> {
    try {
      while (this.lifecycleState === "active" && !signal?.aborted) {
        // Wait for data - await internal dataReadyPromise (never rejects)
        if (this._buffer.length === 0) {
          const result = await this.dataReadyPromise!;

          // If resolved with error (abort/termination), break cleanly without throwing
          if (result instanceof Error) break;
        }

        if (signal?.aborted || this.lifecycleState !== "active") break;

        // Re-check buffer - clearBuffer() might have been called between promise resolve and wake-up
        if (this._buffer.length === 0) continue;

        const output = this._processYield(); // MUST BE SYNCHRONOUS

        yield output;
      }
    } catch (error) {
      // Transition to terminated state (only for real execution errors)
      this.lifecycleState = "terminated";
      this.terminationError = error as Error;
      throw error;
    } finally {
      this.performCleanup();
    }
  }

  private performCleanup(): void {
    // Capture abort reason before nulling references
    const abortReason = this.abortSignal?.reason;

    // If still active, means .return() was called directly without going through dispose/abort
    // This can happen if the iterator consumer calls .return() directly
    if (this.lifecycleState === "active") {
      this.lifecycleState = "aborted";
      // Resolve dataReadyPromise with error to wake any waiting callers
      // Promise never rejects - resolves with Error object instead
      if (this.resolveDataReady) {
        this.resolveDataReady(new PromptBufferAbortError(abortReason));
        this.resolveDataReady = null;
      }
    }

    // If state was already transitioned (by dispose or abort listener),
    // the dataReadyPromise has already been resolved, so we don't need to resolve it again

    // Remove abort event listener to prevent memory leak
    if (this.abortSignal && this.abortListener) {
      this.abortSignal.removeEventListener("abort", this.abortListener);
      this.abortListener = undefined;
    }
    // Null signal reference for garbage collection
    this.abortSignal = undefined;

    // Null generator reference for garbage collection
    this.generator = null;

    // Resolve cleanup promise
    if (this.resolveCleanupComplete) {
      const value = this.lifecycleState === "aborted"
        ? abortReason
        : this.terminationError;
      this.resolveCleanupComplete(value);
      this.resolveCleanupComplete = null;
    }
  }

  protected abstract _validateOutputLimit(data: PromptBufferItem[]): void;
  protected abstract _processYield(): T;
}
