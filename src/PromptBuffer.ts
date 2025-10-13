/**
 * Generic PromptBuffer class for managing streaming user prompts
 * Delivers prompts to AI agent consumers via AsyncIterator interface
 * Supports batch mode (concatenates prompts) and serial mode (one at a time)
 */

import {
  PromptBufferItem,
  PromptBufferContents,
  PromptBufferState,
  PromptBufferConfig,
  SerialConfig,
  BatchConfig,
  onYieldArgs,
  Logger,
  DataReadyResult
} from './types';

import {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferOutputLimitError,
  PromptBufferStateError,
  PromptBufferAbortError
} from './errors';

/** Default no-op logger implementation */
const createDefaultLogger = (): Logger => ({
  debug: () => {},
  warn: () => {},
  error: () => {}
});

export class PromptBuffer<T> implements AsyncIterable<T> {
  // Private properties (readonly)
  readonly #buffer: PromptBufferContents;
  readonly #config: Readonly<PromptBufferConfig<T>>;
  readonly #formatOutput: (content: string) => T;
  readonly #logger: Logger;
  readonly #onYield: ((args: onYieldArgs<T>) => void) | undefined;

  // Lifecycle state
  #lifecycleState: PromptBufferState;
  #abortSignal: AbortSignal | undefined;
  #abortListener: (() => void) | undefined;
  #terminationError: Error | undefined;
  #abortReason: unknown;

  // Generator control
  #generator!: AsyncGenerator<T>;
  #generatorCreated: boolean;

  // Yield recovery cache
  #lastYieldCache: PromptBufferContents | null;
  #lastYieldRestored: boolean;

  // Promise management
  #dataReadyPromise: Promise<DataReadyResult>;
  #resolveDataReady: ((value: DataReadyResult) => void) | null;
  #cleanupCompletePromise: Promise<unknown>;
  #resolveCleanupComplete: ((value: unknown) => void) | null;

  constructor(config: PromptBufferConfig<T>) {
    // Validate configuration (comprehensive validation - collect all errors)
    const errors = [];

    if (typeof config.formatOutput !== "function") {
      errors.push("formatOutput must be function");
    }

    if (typeof config.maxOutputLength !== "number" || config.maxOutputLength <= 0) {
      errors.push("maxOutputLength must be positive number");
    }

    if (typeof config.maxBufferLength !== "number" || config.maxBufferLength <= 0) {
      errors.push("maxBufferLength must be positive number");
    }

    // Batch mode only
    if (config.mode === "batch") {
      if (typeof config.separator !== "string" || !config.separator) {
        errors.push("separator must be non-empty string");
      } else if (config.separator.length > config.maxOutputLength) {
        errors.push("separator length exceeds maxOutputLength");
      }
    }

    // Optional fields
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
    this.#config = Object.freeze({ ...config });

    // Extract and store formatOutput function as direct property
    this.#formatOutput = config.formatOutput;

    // Initialize logger (no-op if not provided)
    this.#logger = config.logger || createDefaultLogger();

    // Extract and store onYield callback as direct property
    this.#onYield = config.onYield;

    // Initialize buffer
    this.#buffer = [];

    // Initialize lifecycle state
    this.#lifecycleState = "active";

    // Initialize generator control
    this.#generatorCreated = false;

    // Initialize yield recovery cache
    this.#lastYieldCache = null;
    this.#lastYieldRestored = false;

    // Setup initial data ready promise
    const { promise, resolve } = Promise.withResolvers<DataReadyResult>();
    this.#dataReadyPromise = promise;
    this.#resolveDataReady = resolve;

    // Setup cleanup complete promise
    const { promise: cleanupPromise, resolve: cleanupResolve } =
      Promise.withResolvers<unknown>();
    this.#cleanupCompletePromise = cleanupPromise;
    this.#resolveCleanupComplete = cleanupResolve;

    // Initialize other properties
    this.#abortSignal = undefined;
    this.#abortListener = undefined;
    this.#terminationError = undefined;
    this.#abortReason = undefined;
  }

  /** Add a single prompt to the buffer */
  addPrompt(item: PromptBufferItem): void {
    // Check state
    if (this.#lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.#lifecycleState,
        "Cannot add prompt after abort/termination"
      );
    }

    // Validate item
    const errors: string[] = [];

    if (typeof item.prompt !== "string" || !item.prompt.trim()) {
      errors.push("prompt must be non-empty string");
    }

    if (item.id !== undefined && (typeof item.id !== "string" || !item.id)) {
      errors.push("id must be non-empty string when provided");
    }

    if (errors.length > 0) {
      throw new PromptBufferValidationError(errors);
    }

    // Delegate for capacity check, output validation, mutation, and signaling
    this.#addToBuffer([item], "push");
  }

  /** Add multiple prompts to the buffer atomically */
  addPrompts(items: PromptBufferItem[]): void {
    // Check state
    if (this.#lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.#lifecycleState,
        "Cannot add prompts after abort/termination"
      );
    }

    // Validate array not empty
    if (!Array.isArray(items) || items.length === 0) {
      throw new PromptBufferValidationError(["items array must not be empty"]);
    }

    // Validate all items
    const errors: string[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) {
        errors.push(`items[${i}] is undefined`);
        continue;
      }

      if (typeof item.prompt !== "string" || !item.prompt.trim()) {
        errors.push(`items[${i}].prompt must be non-empty string`);
      }

      if (item.id !== undefined && (typeof item.id !== "string" || !item.id)) {
        errors.push(`items[${i}].id must be non-empty string when provided`);
      }
    }

    if (errors.length > 0) {
      throw new PromptBufferValidationError(errors);
    }

    // Delegate for capacity check, output validation, mutation, and signaling
    this.#addToBuffer(items, "push");
  }

  /** Get read-only copy of buffer contents */
  getBufferContents(): PromptBufferContents {
    return [...this.#buffer];
  }

  /** Get current number of items in buffer */
  getBufferLength(): number {
    return this.#buffer.length;
  }

  /** Clear buffer and return cleared items */
  clearBuffer(): PromptBufferContents {
    const contents = [...this.#buffer];
    this.#buffer.length = 0;
    return contents;
  }

  /** Returns promise that resolves when buffered prompt data is available */
  onDataAvailable(): Promise<void> {
    // Check state
    if (this.#lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.#lifecycleState,
        "Cannot call onDataAvailable after abort/termination"
      );
    }

    // If buffer already has content, resolve immediately
    if (this.#buffer.length > 0) {
      return Promise.resolve();
    }

    // Wrap internal promise (never rejects) and transform to external API (rejects on error)
    return this.#dataReadyPromise.then((result) => {
      if (result instanceof Error) {
        // Internal promise resolved with error - external API must reject
        return Promise.reject(result);
      }
      // Internal promise resolved with true - data available
      return;
    });
  }

  /** Get current lifecycle state */
  getState(): PromptBufferState {
    return this.#lifecycleState;
  }

  /** Restore the last yielded prompt(s) back to the buffer */
  restoreLastYield(): boolean {
    // Check state
    if (this.#lifecycleState !== "active") {
      throw new PromptBufferStateError(
        this.#lifecycleState,
        "Cannot restore yield after abort/termination"
      );
    }

    // Nothing to restore if never yielded
    if (this.#lastYieldCache === null) {
      return false;
    }

    // Check if already restored
    if (this.#lastYieldRestored) {
      return true;
    }

    // Delegate to #addToBuffer for capacity check, output validation, mutation, and signaling
    this.#addToBuffer(this.#lastYieldCache, "unshift");

    // Mark as restored
    this.#lastYieldRestored = true;

    return true;
  }

  /** Initiate cleanup when instance is no longer needed */
  async dispose(reason?: unknown): Promise<void> {
    // Capture abort reason (first one wins)
    if (this.#abortReason === undefined) {
      this.#abortReason = reason;
    }

    // Transition to aborted (only if still active)
    if (this.#lifecycleState === "active") {
      this.#lifecycleState = "aborted";
    }

    // Resolve dataReadyPromise with error to wake generator loop
    if (this.#resolveDataReady) {
      this.#resolveDataReady(new PromptBufferAbortError(this.#abortReason));
      this.#resolveDataReady = null;
    }

    // If generator exists, await its completion (drains queue, runs finally)
    if (this.#generatorCreated) {
      await this.#generator.return(reason);
    }

    // Remove abort event listener to prevent memory leak
    if (this.#abortSignal && this.#abortListener) {
      this.#abortSignal.removeEventListener("abort", this.#abortListener);
      this.#abortListener = undefined;
    }

    // Null signal reference for garbage collection
    this.#abortSignal = undefined;

    // Resolve cleanup promise with error or abortReason for observability
    if (this.#resolveCleanupComplete) {
      this.#resolveCleanupComplete(this.#terminationError || this.#abortReason);
      this.#resolveCleanupComplete = null;
    }
  }

  /** Returns promise that resolves when cleanup finishes */
  onCleanupComplete(): Promise<unknown> {
    return this.#cleanupCompletePromise;
  }

  /** AsyncIterable implementation - returns AsyncIterator that yields formatted output */
  [Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T> {
    // Check can only start once
    if (this.#generatorCreated) {
      throw new PromptBufferStateError(
        this.#lifecycleState,
        "Iterator already started"
      );
    }

    this.#generatorCreated = true;

    // Store signal reference
    this.#abortSignal = signal;

    // Handle pre-aborted signal
    if (signal?.aborted) {
      this.#triggerDispose(signal.reason);
      // Fall through - iterator methods handle closed state correctly
    } else if (signal) {
      // Register abort listener for future abort
      this.#abortListener = () => {
        this.#triggerDispose(signal.reason);
      };
      signal.addEventListener("abort", this.#abortListener);
    }

    // Initialize native generator
    this.#generator = this.#createGenerator();

    // Return iterator proxy object with wrapper methods
    return {
      next: () => this.#generator.next(),

      return: async (value?: any): Promise<IteratorResult<T>> => {
        this.#triggerDispose(); // Unblock generator
        return this.#generator.return(value);
      },

      throw: async (error?: any): Promise<IteratorResult<T>> => {
        this.#triggerDispose(); // Unblock generator
        return this.#generator.throw(error);
      },
    };
  }

  // Private methods

  /** ONLY method that mutates buffer and resets promise */
  #addToBuffer(data: PromptBufferItem[], operation: "push" | "unshift"): void {
    // Capture state BEFORE mutation
    const wasEmpty = this.#buffer.length === 0;

    // Check capacity
    const newTotal = this.#buffer.length + data.length;
    if (newTotal > this.#config.maxBufferLength) {
      this.#logger.warn(`Prompt rejected due to capacity limit: ${newTotal} > ${this.#config.maxBufferLength}`);
      throw new PromptBufferCapacityError(newTotal, this.#config.maxBufferLength);
    }

    // Validate output limits (mode-specific)
    if (this.#config.mode === "batch") {
      this.#validateBatchOutputLimit(data);
    } else {
      this.#validateSerialOutputLimit(data);
    }

    // Mutate buffer
    if (operation === "push") {
      this.#buffer.push(...data);
    } else {
      this.#buffer.unshift(...data);
    }

    // CRITICAL: Only signal on empty → non-empty transition
    if (wasEmpty && this.#buffer.length > 0) {
      this.#resetDataReadyPromise();
    }
  }

  /** Calculate total length including separators for batch mode */
  #calculateBatchedLength(): number {
    if (this.#buffer.length === 0) return 0;

    const promptsLength = this.#buffer.reduce(
      (sum, item) => sum + item.prompt.length,
      0
    );
    // TypeScript knows config has separator in batch mode
    const separator = (this.#config as BatchConfig<T>).separator;
    const separatorsLength = (this.#buffer.length - 1) * separator.length;
    return promptsLength + separatorsLength;
  }

  /** Validate concatenated total length for batch mode */
  #validateBatchOutputLimit(data: PromptBufferItem[]): void {
    const currentBatchedLength = this.#calculateBatchedLength();
    const newDataLength = data.reduce((sum, item) => sum + item.prompt.length, 0);

    const separator = (this.#config as BatchConfig<T>).separator;
    const currentBufferSeparators = currentBatchedLength > 0 ? separator.length : 0;
    const newDataSeparators = (data.length - 1) * separator.length;

    const totalLength =
      currentBatchedLength +
      currentBufferSeparators +
      newDataLength +
      newDataSeparators;

    if (totalLength > this.#config.maxOutputLength) {
      throw new PromptBufferOutputLimitError(
        totalLength,
        this.#config.maxOutputLength
      );
    }
  }

  /** Validate each individual prompt length for serial mode */
  #validateSerialOutputLimit(data: PromptBufferItem[]): void {
    for (let i = 0; i < data.length; i++) {
      const prompt = data[i]?.prompt;
      if (prompt && prompt.length > this.#config.maxOutputLength) {
        throw new PromptBufferOutputLimitError(
          prompt.length,
          this.#config.maxOutputLength
        );
      }
    }
  }

  /** Reset data ready promise - called only by #addToBuffer() */
  #resetDataReadyPromise(): void {
    // Resolve current promise with true (data available)
    if (this.#resolveDataReady) {
      this.#resolveDataReady(true);
      this.#logger.debug("Data available signal sent");
    }

    // Create new promise for next wait
    const { promise, resolve } = Promise.withResolvers<DataReadyResult>();
    this.#dataReadyPromise = promise;
    this.#resolveDataReady = resolve;
  }

  /** Main generator implementation */
  async *#createGenerator(): AsyncGenerator<T> {
    try {
      while (this.#lifecycleState === "active") {
        // If buffer has data, process it
        if (this.#buffer.length > 0) {
          const output =
            this.#config.mode === "batch"
              ? this.#processBatchYield()
              : this.#processSerialYield();

          yield output;
        } else {
          // If buffer empty, wait for data
          const result = await this.#dataReadyPromise;
          // Check result after await - if Error, loop exits via while condition
        }
      }
    } catch (error) {
      // Catch error and transition to terminated
      this.#lifecycleState = "terminated";
      this.#terminationError =
        error instanceof Error ? error : new Error(String(error));
      this.#logger.error("Generator terminated with error", error);
      // Re-throw to propagate to consumer
      throw error;
    } finally {
      this.#triggerDispose(); // Initiate cleanup
    }
  }

  /** Common yield processing with recovery cache management */
  #performYield(itemsToYield: PromptBufferItem[], content: string): T {
    try {
      const output = this.#formatOutput(content);

      // Call onYield callback if provided (synchronous)
      if (this.#onYield) {
        try {
          this.#onYield({ output, items: itemsToYield });
        } catch (error) {
          this.#logger.error("onYield callback threw error", error);
          throw error;
        }
      }

      // Reset restoration flag and update cache
      this.#lastYieldRestored = false;
      this.#lastYieldCache = [...itemsToYield];

      return output;
    } catch (error) {
      // If any step fails, buffer state remains unchanged
      throw error;
    }
  }

  /** Process batch yield - concatenates all buffer contents */
  #processBatchYield(): T {
    const separator = (this.#config as BatchConfig<T>).separator;
    const content = this.#buffer.map((item) => item.prompt).join(separator);
    const items = [...this.#buffer];

    const output = this.#performYield(items, content);
    this.#buffer.length = 0; // Buffer cleared AFTER performYield completes

    return output;
  }

  /** Process serial yield - takes first item from buffer */
  #processSerialYield(): T {
    const item = this.#buffer[0];
    if (!item) {
      throw new Error('No item in buffer for serial yield');
    }

    const output = this.#performYield([item], item.prompt);
    this.#buffer.shift(); // Item removed AFTER performYield completes

    return output;
  }

  /** Trigger dispose without blocking (fire-and-forget with error logging) */
  #triggerDispose(reason?: unknown): void {
    this.dispose(reason).catch(err => {
      this.#logger.error(`Error during dispose(): ${err}`);
    });
  }
}