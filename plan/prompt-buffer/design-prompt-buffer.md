# WORKING

## Open Items

- None

## Pending Requirements Updates

- none

## Research and References

**Prompt Buffer Implementation Details:** `plan/prompt-buffer/ref-implementation-details.md`
**Prompt Buffer Requirements Specification:** `plan/prompt-buffer/requirements-prompt-buffer.md` (this component)
**ClaudeSession Design Specification:** `plan/claude-session/design-claude-session.md` (parent component)
**SDK Patterns:** `plan/claude-session/research/ref-sdk-patterns.md`
**Async Generator Pattern:** `plan/research/ref-async-generator.md`

---

# DESIGN: PromptBuffer

## Objective

Design a generic `PromptBuffer<T>` component that manages streaming user prompt inputs and delivers them to ai agent consumers via AsyncIterator interface. The component supports two operational modes: batch mode (concatenates all buffered prompts for conversational coherence) and serial mode (yields one prompt at a time for deterministic testing). A reference implementation demonstrates integration with the Claude Code TypeScript SDK.

## Dependencies

- **TypeScript**: ES2024 lib support required for `Promise.withResolvers()`
- **Runtime**: Node.js with ES2022+ (async/await, async iterators)

## Technical Assumptions

- JavaScript single-threaded execution ensures synchronous method execution is atomic [language guarantee]
- Native async generators maintain FIFO ordering for pending `next()` calls [validated by spike]
- Native generators handle multiple `return()` calls idempotently [validated by spike]

## Architecture Approach

1. **Generic with mode config**: Single `PromptBuffer<T>` class, discriminated union config types (`SerialConfig<T>` | `BatchConfig<T>`).
2. **Generator Wrapper**: Intercepts `return()`/`throw()` to call `dispose()` first (wakes blocked generator by resolving promise).
3. **Single-location buffer mutation**: ONLY `#addToBuffer()` mutates buffer and resets promise.
4. **Efficient promise signaling**: Promise only resets in `#addToBuffer()` on empty → non-empty buffer transition.

## Detailed Type/Class Definition (All Members)

### PromptBuffer<T>

```typescript
class PromptBuffer<T> {
  // Private properties (readonly)
  readonly #buffer: PromptBufferContents;
  readonly #config: Readonly<PromptBufferConfig<T>>;
  readonly #formatOutput: (content: string) => T;
  readonly #logger: Logger;
  readonly #onYield?: (args: onYieldArgs<T>) => void;

  // Lifecycle state
  #lifecycleState: PromptBufferState;
  #abortSignal?: AbortSignal;
  #abortListener?: () => void;
  #terminationError?: Error;
  #abortReason?: unknown;

  // Generator control
  #generator!: AsyncGenerator<T>;
  #generatorCreated: boolean;

  // Yield recovery cache
  #lastYieldCache: PromptBufferContents | null;
  #lastYieldRestored: boolean;

  // Promise management
  #dataReadyPromise: Promise<DataReadyResult> | null;
  #resolveDataReady: ((value: DataReadyResult) => void) | null;
  #cleanupCompletePromise: Promise<unknown> | null;
  #resolveCleanupComplete: ((value: unknown) => void) | null;

  constructor(config: PromptBufferConfig<T>);

  addPrompt(item: PromptBufferItem): void;
  addPrompts(items: PromptBufferItem[]): void;
  getBufferContents(): PromptBufferContents;
  getBufferLength(): number;
  clearBuffer(): PromptBufferContents;
  onDataAvailable(): Promise<void>;
  getState(): PromptBufferState;
  restoreLastYield(): boolean;
  dispose(reason?: unknown): Promise<void>;
  onCleanupComplete(): Promise<unknown>;
  [Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>;

  #addToBuffer(data: PromptBufferItem[], operation: "push" | "unshift"): void;
  #validateBatchOutputLimit(data: PromptBufferItem[]): void;
  #validateSerialOutputLimit(data: PromptBufferItem[]): void;
  #resetDataReadyPromise(): void;
  #calculateBatchedLength(): number;
  #performYield(itemsToYield: PromptBufferItem[], content: string): T;
  #processBatchYield(): T;
  #processSerialYield(): T;
  async *#createGenerator(): AsyncGenerator<T>;
}
```

### Supporting Types

```typescript
type PromptBufferItem = {
  prompt: string; // User prompt content
  id?: string; // Optional caller-provided identifier for correlation
};

type PromptBufferContents = PromptBufferItem[];
// Array type for buffer contents returned by public accessors

type PromptBufferState = "active" | "aborted" | "terminated";
// Lifecycle state: active (operational), aborted (clean shutdown), terminated (error shutdown)

type onYieldArgs<T> = {
  output: T; // Formatted output that will be yielded to consumer
  items: PromptBufferItem[]; // Original buffer items that contributed to output
};
// Arguments passed to onYield callback after formatting, before yield

interface Logger {
  debug(message: string, data?: any): void; // Debug-level logging
  warn(message: string, data?: any): void; // Warning-level logging
  error(message: string, data?: any): void; // Error-level logging
}
// Optional logger interface for observability

type SerialConfig<T> = {
  mode: "serial"; // Serial mode: yields one prompt at a time
  formatOutput: (content: string) => T; // Transform string content to output type T
  maxOutputLength: number; // Maximum length for individual prompt
  maxBufferLength: number; // Maximum number of items in buffer
  logger?: Logger; // Optional logger
  onYield?: (args: onYieldArgs<T>) => void; // Optional synchronous callback before yield
};

type BatchConfig<T> = {
  mode: "batch"; // Batch mode: concatenates all buffered prompts
  separator: string; // String to join prompts (must be non-empty)
  formatOutput: (content: string) => T; // Transform concatenated string to output type T
  maxOutputLength: number; // Maximum length for concatenated output
  maxBufferLength: number; // Maximum number of items in buffer
  logger?: Logger; // Optional logger
  onYield?: (args: onYieldArgs<T>) => void; // Optional synchronous callback before yield
};

type PromptBufferConfig<T> = SerialConfig<T> | BatchConfig<T>;
// Discriminated union: mode determines which config structure is used
```

### Error Classes

```typescript
class PromptBufferValidationError extends Error {
  readonly errors: string[];
  // Thrown for invalid configuration or prompt inputs
  // Exposes array of all validation error messages for debugging
}

class PromptBufferCapacityError extends Error {
  readonly currentLength: number;
  readonly maxBufferLength: number;
  // Thrown when adding prompt(s) would exceed maxBufferLength
  // Exposes current and maximum buffer length for diagnostics
}

class PromptBufferOutputLimitError extends Error {
  readonly attemptedLength: number;
  readonly maxOutputLength: number;
  // Thrown when prompt (serial) or concatenated batch exceeds maxOutputLength
  // Exposes attempted and maximum output length for diagnostics
}

class PromptBufferStateError extends Error {
  readonly state: PromptBufferState;
  // Thrown when operations occur after abort/termination or multiple iterator requests
  // Exposes current lifecycle state to distinguish cancellation from failure
}

class PromptBufferAbortError extends Error {
  readonly reason?: unknown;
  // Thrown to signal user-initiated aborts to awaiting consumers
  // Exposes optional reason from signal.reason for diagnostics
  // Enables callers to distinguish abort from normal completion
}
```

## Data Model and Persistence Schema

This component maintains in-memory state only (no persistence). All state is defined in the class properties above.

## Core State, Lifecycle, and Resource Management

### State Machine and Transitions

**State Machine:**

- `active` → [`aborted` | `terminated`] (one-way)
- `#generatorCreated` flag prevents multiple generator initialization
- Cleanup runs via finally block in all termination paths

**State Transitions:**

| From State | Trigger                    | To State   | Action                         | Location                 |
| ---------- | -------------------------- | ---------- | ------------------------------ | ------------------------ |
| (initial)  | Constructor completes      | active     | Initialize properties          | Constructor              |
| active     | `[Symbol.asyncIterator]()` | active     | Create generator, return proxy | [Symbol.asyncIterator]() |
| active     | AbortSignal fires          | aborted    | Call `#abort()`                | Abort listener           |
| active     | `iterator.return()`        | aborted    | Call `#abort()` then delegate  | Wrapper return()         |
| active     | `dispose()`                | aborted    | Call `#abort()`                | dispose()                |
| active     | Error in generator         | terminated | Set state in catch block       | #createGenerator() catch |
| active     | `iterator.throw()`         | terminated | Call `#abort()` then delegate  | Wrapper throw()          |
| aborted    | `dispose()`                | aborted    | No-op (`#abort()` idempotent)  | dispose()                |
| terminated | `dispose()`                | terminated | No-op (`#abort()` idempotent)  | dispose()                |

**AsyncIterator Protocol Compliance:**

| Method / State     | active                       | aborted                          | terminated                       |
| ------------------ | ---------------------------- | -------------------------------- | -------------------------------- |
| **next()**         | `{done: false, value: T}`    | `{done: true, value: undefined}` | `{done: true, value: undefined}` |
| **return(value?)** | `{done: true, value: value}` | `{done: true, value: value}`     | `{done: true, value: value}`     |
| **throw(error)**   | `.reject(error)`             | `.reject(error)`                 | `.reject(error)`                 |

**Blocked Operations (throw PromptBufferStateError):**

| Operation                  | Blocked States               |
| -------------------------- | ---------------------------- |
| `[Symbol.asyncIterator]()` | `#generatorCreated === true` |
| `[Symbol.asyncIterator]()` | aborted, terminated          |
| `addPrompt()`              | aborted, terminated          |
| `addPrompts()`             | aborted, terminated          |
| `onDataAvailable()`        | aborted, terminated          |
| `restoreLastYield()`       | aborted, terminated          |

### Complete Abort Flow

**Abort Sequence:** When abort is triggered (AbortSignal fires, iterator.return() called, or dispose() called):

1. **Immediate State Transition** - `#abort()` method transitions lifecycleState from "active" to "aborted"
2. **Wake Generator Loop** - `#abort()` resolves dataReadyPromise with PromptBufferAbortError (never rejects)
3. **Generator Detects Termination** - Loop condition `while (this.#lifecycleState === 'active')` becomes false, loop exits
4. **Finally Block Executes** - #performCleanup() removes event listeners and resolves cleanup promise
5. **Wrapper Delegates** - Wrapper's return() method calls native generator.return() which drains pending queue
6. **Buffer Preserved** - - Buffer contents preserved for inspection by caller

### Resource Management and Cleanup

All resources must be properly cleaned up on abort or termination. The cleanup logic is centralized in `#performCleanup()` which is called from the generator finally block.

| Resource                 | Cleanup Action                  | Purpose                                                 |
| ------------------------ | ------------------------------- | ------------------------------------------------------- |
| `abortListener`          | `removeEventListener`           | Prevent memory leaks from dangling event listeners      |
| `abortSignal`            | `abortSignal = undefined`       | Release signal reference for garbage collection         |
| `dataReadyPromise`       | `resolveDataReady(error)`       | Wake generator loop awaiting data (never rejects)       |
| `resolveDataReady`       | `resolveDataReady = null`       | Prevent stale resolver calls after cleanup              |
| `cleanupCompletePromise` | `resolveCleanupComplete()`      | Notify external observers that cleanup finished         |
| `resolveCleanupComplete` | `resolveCleanupComplete = null` | Prevent stale resolver calls after cleanup completes    |
| `lifecycleState`         | `'aborted'` or `'terminated'`   | Block further operations, track termination reason      |
| `#buffer`                | **PRESERVED** - no cleanup      | Buffer contents maintained for inspection after cleanup |

---

## Implementation Details

### Critical Requirements

These patterns address intricate async coordination challenges. Implementation must follow these patterns exactly to prevent subtle race conditions, memory leaks, and data corruption.

1. **Generic with mode config**: Single `PromptBuffer<T>` class, discriminated union config types (`SerialConfig<T>` | `BatchConfig<T>`).
2. **Generator Wrapper**: Intercepts `return()`/`throw()` to call `dispose()` first (wakes blocked generator by resolving promise).
3. **Single-location buffer mutation**: ONLY `#addToBuffer()` mutates buffer and resets promise.
4. **Efficient promise signaling**: Promise only resets in `#addToBuffer()` on empty → non-empty buffer transition.
5. **Consumer-defined output**: Consumer provides `formatOutput: (content: string) => T` function to define output format.
6. **Resolve-based promise**: `dataReadyPromise` never rejects - prevents thrown errors in generator loop.
7. **Async dispose()**: `dispose()` is called without `await` in `return()`, `throw()`, and `finally` block to trigger async cleanup
8. **Synchronous yield processing**: Yield methods are synchronous to ensure atomicity.
9. **Transactional yield**: Buffer mutation happens at the end of yield sequence. If onYield throws, buffer remains unchanged.
10. **Yield recovery**: Each yield caches original `PromptBufferItem[]`. `restoreLastYield()` prepends to buffer

### `constructor(config: PromptBufferConfig<T>)`

```typescript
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
  this.#logger = config.logger || {
    debug: () => {},
    warn: () => {},
    error: () => {},
  };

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

  // Setup initial data ready promise (includes both resolve and reject)
  this.#resetDataReadyPromise();

  // Setup cleanup complete promise
  const { promise: cleanupPromise, resolve: cleanupResolve } =
    Promise.withResolvers<unknown>();
  this.#cleanupCompletePromise = cleanupPromise;
  this.#resolveCleanupComplete = cleanupResolve;

  // Initialize other properties
  this.#abortSignal = undefined;
  this.#abortListener = undefined;
  this.#terminationError = undefined;
}
```

### `#resetDataReadyPromise(): void`

This method is called ONLY by `#addToBuffer()` (plus initial setup in constructor). It atomically resolves the current promise with `true` (waking any waiters) then creates a new promise.

```typescript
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
```

### `#addToBuffer(data: PromptBufferItem[], operation: 'push' | 'unshift'): void`

This is the ONLY method that mutates the buffer and calls `#resetDataReadyPromise()`. All buffer mutations must go through this method.

```typescript
#addToBuffer(data: PromptBufferItem[], operation: 'push' | 'unshift'): void {
  // Capture state BEFORE mutation
  const wasEmpty = this.#buffer.length === 0;

  // Check capacity
  const newTotal = this.#buffer.length + data.length;
  if (newTotal > this.#config.maxBufferLength) {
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
```

### `#calculateBatchedLength(): number`

Helper method for batch mode to calculate total length including separators.

```typescript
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
```

### `#validateBatchOutputLimit(data: PromptBufferItem[]): void`

Validate concatenated total length for batch mode.

```typescript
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
```

### `#validateSerialOutputLimit(data: PromptBufferItem[]): void`

Validate each individual prompt length for serial mode.

```typescript
#validateSerialOutputLimit(data: PromptBufferItem[]): void {
  for (let i = 0; i < data.length; i++) {
    const prompt = data[i].prompt;
    if (prompt.length > this.#config.maxOutputLength) {
      throw new PromptBufferOutputLimitError(
        prompt.length,
        this.#config.maxOutputLength
      );
    }
  }
}
```

### `addPrompt(item: PromptBufferItem): void`

Must delegate to `#addToBuffer()` for buffer mutation and promise signaling - if this doesn't happen, generator loop hangs forever.

```typescript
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
```

**Errors:**

- `PromptBufferValidationError`: Invalid inputs (includes array of all validation errors)
- `PromptBufferCapacityError`: From `#addToBuffer()` - buffer at `maxBufferLength`
- `PromptBufferOutputLimitError`: From `#addToBuffer()` → validation
- `PromptBufferStateError`: Called after abort/termination

### `addPrompts(items: PromptBufferItem[]): void`

Atomic batch operation - validates all items before adding any to buffer (all-or-nothing semantics).

```typescript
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
```

**Errors:**

- `PromptBufferValidationError`: Invalid inputs, empty array (includes array of all validation errors)
- `PromptBufferCapacityError`: From `#addToBuffer()` - batch would exceed `maxBufferLength`
- `PromptBufferOutputLimitError`: From `#addToBuffer()` → validation
- `PromptBufferStateError`: Called after abort/termination

### `onDataAvailable(): Promise<void>`

Internal `dataReadyPromise` never rejects, but external API transforms Error results into rejections for idiomatic promise semantics.

```typescript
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
  // NOTE: Each call creates new .then() chain but underlying dataReadyPromise is shared
  // so all concurrent callers wait on same promise and resolve simultaneously
  return this.#dataReadyPromise.then((result) => {
    if (result instanceof Error) {
      // Internal promise resolved with error - external API must reject
      return Promise.reject(result);
    }
    // Internal promise resolved with true - data available
    return;
  });
}
```

### `getBufferContents(): PromptBufferContents`

```typescript
getBufferContents(): PromptBufferContents {
  return [...this.#buffer];
}
```

### `getBufferLength(): number`

```typescript
getBufferLength(): number {
  return this.#buffer.length;
}
```

### `clearBuffer(): PromptBufferContents`

```typescript
clearBuffer(): PromptBufferContents {
  const contents = [...this.#buffer];
  this.#buffer.length = 0;
  return contents;
}
```

### `getState(): PromptBufferState`

```typescript
getState(): PromptBufferState {
  return this.#lifecycleState;
}
```

### `restoreLastYield(): boolean`

Returns `true` if cached items restored or already restored, `false` if nothing to restore.

```typescript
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
```

**Errors:**

- `PromptBufferStateError`: Called after abort/termination
- `PromptBufferCapacityError`: From `#addToBuffer()` - restoring would exceed `maxBufferLength`
- `PromptBufferOutputLimitError`: From `#addToBuffer()` → validation

### `[Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>`

```typescript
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
    this.dispose(signal.reason);
    // Fall through - iterator methods handle closed state correctly
  } else if (signal) {
    // Register abort listener for future abort
    this.#abortListener = () => {
      this.dispose(signal.reason);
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
```

### `async *#createGenerator(): AsyncGenerator<T>`

```typescript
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
  } finally {
    this.#triggerDispose(); // Initiate cleanup
  }
}
```

### `#performYield(itemsToYield: PromptBufferItem[], content: string): T`

```typescript
#performYield(itemsToYield: PromptBufferItem[], content: string): T {
  const output = this.#formatOutput(content);
  this.#onYield?.({ output, items: itemsToYield });

  // Reset restoration flag and update cache
  this.#lastYieldRestored = false;
  this.#lastYieldCache = itemsToYield;

  return output;
}
```

### `#processBatchYield(): T`

```typescript
#processBatchYield(): T {
  const separator = (this.#config as BatchConfig<T>).separator;
  const content = this.#buffer.map((item) => item.prompt).join(separator);
  const items = [...this.#buffer];

  const output = this.#performYield(items, content);
  this.#buffer.length = 0; // Buffer cleared AFTER performYield completes

  return output;
}
```

### `#processSerialYield(): T`

```typescript
#processSerialYield(): T {
  const item = this.#buffer[0];

  const output = this.#performYield([item], item.prompt);
  this.#buffer.shift(); // Item removed AFTER performYield completes

  return output;
}
```

### `onCleanupComplete(): Promise<unknown>`

```typescript
onCleanupComplete(): Promise<unknown> {
  return this.#cleanupCompletePromise;
}
```

### `#triggerDispose(reason?: unknown): void`

```typescript
#triggerDispose(reason?: unknown): void {
  this.dispose(reason).catch(err => {
    this.#logger.error(`Error during dispose(): ${err}`);
  });
}
```

### `async dispose(reason?: unknown): Promise<void>`

```typescript
async dispose(reason?: unknown): Promise<void> {
  // Capture abort reason (first one wins)
  if (!this.#abortReason) {
    this.#abortReason = reason;
  }

  // Transition to aborted (only if still active)
  if (this.#lifecycleState === "active") {
    this.#lifecycleState = "aborted";
  }

  // Resolve dataReadyPromise with error to wake generator loop
  // Promise never rejects - resolves with Error object instead
  if (this.#resolveDataReady) {
    this.#resolveDataReady(new PromptBufferAbortError(this.#abortReason));
    this.#resolveDataReady = null;
  }

  // If generator exists, await its completion (drains queue, runs finally)
  // If already completed, return() is a no-op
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
```

---

## Claude Code SDK Integration

The PromptBuffer component must be tested with Claude Code TypeScript SDK types to validate the generic architecture works correctly.

**SDK Message Type (from @anthropic-ai/sdk):**

```typescript
type SDKUserMessage = {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
};
```

**formatOutput Function for SDK Integration:**

```typescript
const formatOutput = (content: string): SDKUserMessage => ({
  type: "user",
  message: {
    role: "user",
    content,
  },
});
```

**Integration Test Requirements:**

- Verify PromptBuffer<SDKUserMessage> compiles with SDK types
- Verify SDK's query() method accepts PromptBuffer as AsyncIterable input
- Verify both batch and serial modes work with SDK consumption
- Test scenarios documented in plan/claude-session/research/ref-sdk-patterns.md

## Test Specification

### Testing Philosophy

Tests focus on the high-risk areas: concurrent operations, async coordination, state transitions, and synchronous execution guarantees. Tests validate behavior, not implementation details. Async timing dependencies are tested explicitly with deliberate race conditions and staggered operations.

### Test Types & Purpose

**Unit Tests**

- **What:** Individual methods, state transitions, error conditions, mode-specific behavior (batch vs serial)
- **Why:** Fast feedback on core logic, validation, and error handling
- **Coverage Target:** All public methods, all state transitions, all error classes

**Integration Tests**

- **What:** AsyncIterator consumption by SDK-like consumer, concurrent addPrompt operations with real async contexts, abort signal integration
- **Why:** Verify AsyncIterator protocol, promise coordination, FIFO queue processing, and SDK contract compliance
- **Coverage Target:** All AsyncIterator protocol methods (.next(), .return(), .throw()), all lifecycle transitions under load, concurrent next() call ordering

### Test Boundaries & Mocking Strategy

**Real Implementations (No Mocking):**

- AsyncGenerator and iterator protocol (test actual async behavior)
- Promise coordination (dataReadyPromise with both resolve and reject)
- AbortSignal (use real AbortController instances)
- State transitions (test actual lifecycle management)

**Mocking Required:**

- onYield callback (spy to verify arguments and test throw behavior)
- Logger (stub to avoid console noise)
- Time-dependent operations (use fake timers for staggered timing tests)

**SDK Integration:**

- Tests use for-await-of pattern matching actual SDK consumption behavior
- SDK calls `next()` after each conversational turn (actual timing: ~3000ms during Claude's thinking/response period - see `ref-sdk-patterns.md`)
- Tests verify AsyncIterator contract directly without simulating SDK's long delays (tests focus on protocol correctness, not timing simulation)

### Test Data Approach

**Concurrent Operation Patterns:**

- Generate arrays of async operations with staggered timing (0-50ms delays)
- Use Promise.all() to execute concurrent addPrompt() calls
- Vary prompt content length to test batching limits
- Test both uniform timing (all at once) and staggered timing (spread over 100ms)

**State Transition Sequences:**

- Test all valid state paths: active → aborted, active → terminated
- Test invalid transitions (e.g., addPrompt after abort, multiple [Symbol.asyncIterator]() calls)
- Test abort during each phase (pre-aborted signal, during await, during yield)

**Error Injection Points:**

- Constructor validation (invalid config combinations)
- addPrompt validation (invalid prompts, capacity exceeded, output limit)
- onYield callback throws
- Iterator .throw() called

### Performance Gates

- **Concurrent addPrompt safety**: 15 concurrent addPrompt() calls with 50 total prompts complete without data loss or corruption in <200ms
- **Abort responsiveness**: AbortSignal.abort() triggers state transition to "aborted" within 10ms (excluding in-flight atomic yield completion)
- **Memory safety**: No event listeners remaining after cleanup (verify with listener count assertions)
- **FIFO ordering**: Concurrent prompts delivered in exact arrival order regardless of timing variations

### Critical Test Scenarios

**Concurrent Operations (Success Criteria #1, #2)**

- **Scenario:** 15 concurrent addPrompt() calls, all complete before iterator starts - verify all 50 prompts buffered in FIFO order, no loss
- **Scenario:** 15 concurrent addPrompt() calls with staggered timing (0-50ms delays) while iterator is active - verify all prompts delivered in arrival order
- **Scenario:** AbortSignal fires during 15 concurrent addPrompt() calls - verify all in-flight calls complete or throw PromptBufferStateError, buffer preserves all successfully-added prompts, subsequent calls throw PromptBufferStateError
- **Edge Case:** maxBufferLength exceeded during concurrent adds - verify PromptBufferCapacityError thrown, buffer state consistent (not corrupted)
- **Edge Case:** clearBuffer() called while concurrent addPrompt() operations in flight - verify no dataReadyPromise orphaning, all completed adds accounted for

**Lifecycle and State Management**

- **Scenario:** Iterator started, AbortSignal fires while awaiting data - verify transition to "aborted", cleanup completes, onCleanupComplete() resolves with signal.reason
- **Scenario:** Iterator started, .return() called externally - verify transition to "aborted", buffer preserved, cleanup completes
- **Scenario:** Iterator started, .throw() called externally - verify transition to "terminated", error stored, cleanup completes, onCleanupComplete() resolves with error
- **Error Case:** addPrompt() called after abort - verify PromptBufferStateError thrown with state metadata
- **Error Case:** onDataAvailable() called after termination - verify PromptBufferStateError thrown with state metadata
- **Error Case:** [Symbol.asyncIterator]() called twice - verify PromptBufferStateError thrown on second call
- **Scenario:** clearBuffer() called after abort/termination - verify returns buffer contents and clears successfully (memory cleanup allowed)

**Yield Sequence Synchronicity (Success Criteria #3)**

- **Scenario:** onYield callback throws during yield processing - verify buffer unchanged, error propagates to iterator consumer, state transitions to "terminated"
- **Scenario:** AbortSignal fires during synchronous yield processing (between await return and yield) - verify synchronous processing completes, then transitions to "aborted"
- **Scenario:** Multiple yields in sequence, onYield throws on third yield - verify first two yields succeeded with buffer mutations, third yield fails with buffer unchanged
- **Edge Case:** onYield callback throws but error is caught - verify buffer still unchanged (consistency preserved even if error handling changes)

**Promise Coordination**

- **Scenario:** onDataAvailable() called before any prompts added - verify promise pending until addPrompt() called, then resolves
- **Scenario:** onDataAvailable() called after prompts exist - verify promise resolves immediately
- **Scenario:** onDataAvailable() called after abort - verify promise rejects with PromptBufferAbortError
- **Scenario:** Multiple concurrent onDataAvailable() calls with single addPrompt() - verify all callers resolve simultaneously (same promise instance)
- **Scenario:** dataReadyPromise resolved, generator loop consumes data, new onDataAvailable() call - verify new promise instance created by `_addToBuffer()` (not by clearBuffer or other methods)
- **Edge Case:** dataReadyPromise resolved with error in cleanup, onDataAvailable() called again - verify rejects with error, resolveDataReady is null

**Yield Recovery (Success Criteria #4)**

- **Scenario (batch mode):** Yield batch of 3 prompts, call restoreLastYield() - verify all 3 individual PromptBufferItems restored to front of buffer in original order, returns true
- **Scenario (serial mode):** Yield single prompt, call restoreLastYield() - verify single PromptBufferItem restored to front of buffer, returns true
- **Scenario:** Restore cached items, verify next yield delivers restored items first - verify restored prompts appear at buffer front and are re-yielded before any new prompts
- **Scenario:** Call restoreLastYield() twice without yielding between calls - verify first call returns true (restores), second call returns true (already in buffer, idempotent), items not duplicated in buffer
- **Scenario:** Restore cached items, yield them via iterator, call restoreLastYield() again - verify returns true (cache persists, restores again to support multiple interrupt cycles)
- **Scenario:** Yield batch A, yield batch B, call restoreLastYield() - verify only batch B items restored (most recent yield only)
- **Scenario:** Call restoreLastYield() before any yields - verify returns false (lastYieldCache is null)
- **Scenario:** Restore cached items, add new prompts, verify order - verify restored items at front, new items after
- **Scenario:** Call restoreLastYield() after abort - verify throws PromptBufferStateError with "aborted" state
- **Scenario:** Call restoreLastYield() after termination - verify throws PromptBufferStateError with "terminated" state
- **Edge Case:** Restore cached items, clearBuffer() removes them, call restoreLastYield() again - verify returns true (re-restores from cache)

**Batch Add Operations (Success Criteria #5)**

- **Scenario:** Add batch of 5 prompts - verify all prompts validated before any added (inspect buffer between validation and add operations)
- **Scenario:** Add batch with validation failure at index 3 - verify buffer unchanged, no prompts from batch added
- **Scenario:** Add batch that would exceed maxBufferLength - verify PromptBufferCapacityError, buffer unchanged
- **Scenario (batch mode):** Add batch where total concatenated length (with existing buffer + separators) exceeds maxOutputLength - verify PromptBufferOutputLimitError, buffer unchanged
- **Scenario (serial mode):** Add batch where one prompt exceeds maxOutputLength - verify PromptBufferOutputLimitError, buffer unchanged
- **Scenario:** Empty array - verify PromptBufferValidationError thrown
- **Scenario:** Successfully add batch of 10 prompts - verify dataReadyPromise resolved once (not 10 times), all prompts in buffer in correct order
- **Scenario:** Add batch while iterator active - verify all prompts added to buffer and yielded in FIFO order
- **Scenario:** Call addPrompts() after abort - verify PromptBufferStateError thrown

**Error Handling and Validation**

- **Constructor:**
  - Invalid maxOutputLength (zero, negative, non-number) - verify PromptBufferValidationError with all errors
  - Invalid separator (empty string, exceeds maxOutputLength) - verify PromptBufferValidationError
  - Multiple validation failures - verify PromptBufferValidationError.errors array contains all errors
- **addPrompt:**
  - Invalid prompt (empty, whitespace-only, non-string) - verify PromptBufferValidationError
  - Invalid id (empty after String coercion) - verify PromptBufferValidationError
  - Multiple validation failures - verify single PromptBufferValidationError with errors array
  - Output limit exceeded - verify PromptBufferOutputLimitError with attemptedLength and maxOutputLength
- **addPrompts:**
  - Empty array - verify PromptBufferValidationError
  - Invalid prompt in batch (empty, whitespace-only, non-string at index 2) - verify PromptBufferValidationError with index in error message
  - Invalid id in batch (empty after String coercion at index 1) - verify PromptBufferValidationError with index
  - Multiple validation failures across batch - verify single PromptBufferValidationError with errors array containing all failures with indices
  - Capacity exceeded - verify PromptBufferCapacityError when current buffer + batch length exceeds maxBufferLength
  - Output limit exceeded (batch mode) - verify PromptBufferOutputLimitError when total concatenated length exceeds maxOutputLength
  - Output limit exceeded (serial mode) - verify PromptBufferOutputLimitError when any individual prompt exceeds maxOutputLength
  - Validation failure leaves buffer unchanged - verify buffer state identical before/after failed addPrompts()
  - Called after abort - verify PromptBufferStateError thrown
  - dataReadyPromise resolved once - verify single resolution after successful batch add, not per prompt
- **Abort scenarios:**
  - [Symbol.asyncIterator]() with pre-aborted signal - verify immediate PromptBufferAbortError throw, state transitions to "aborted"
  - AbortSignal with custom reason - verify PromptBufferAbortError.reason matches signal.reason

**Mode-Specific Behavior**

- **Batch mode:**
  - Empty buffer yield - verify empty string returned
  - Single prompt - verify no separator added
  - Multiple prompts - verify correct separator placement between prompts, FIFO order
  - `_calculateBatchedLength()` - verify correct calculation with empty buffer, single prompt, multiple prompts
  - Output limit validation - verify addPrompt rejects when concatenated total would exceed maxOutputLength
  - Separator length validation - verify separator exceeding maxOutputLength rejected in constructor
- **Serial mode:**
  - Single prompt yield - verify only first prompt yielded, buffer length decreases by 1
  - Subsequent yields - verify FIFO order maintained across multiple .next() calls
  - maxOutputLength validation - verify single prompt exceeding limit throws PromptBufferOutputLimitError

**Memory Safety**

- **Scenario:** Complete lifecycle (active → aborted) - verify AbortSignal listener removed, no dangling references
- **Scenario:** Complete lifecycle (active → terminated) - verify cleanup completes, onCleanupComplete() resolves
- **Edge Case:** Rapid abort/cleanup cycles - verify no listener accumulation, no memory leaks

### Test Implementation Notes

**Test Organization:**

- File structure: `test/prompt-buffer/` with separate files for PromptBuffer unit tests, mode-specific tests, and integration tests
- Naming: `PromptBuffer.test.ts` for unit tests, `PromptBuffer.integration.test.ts` for async/concurrency tests, `PromptBuffer.modes.test.ts` for mode-specific behavior

**Test Utilities:**

- `createMockLogger()`: Returns spy logger with debug/warn/error methods
- `createOnYieldSpy()`: Returns spy callback for onYield with configurable throw behavior
- `staggeredPrompts(count, delayMs)`: Generates array of delayed addPrompt operations
- `consumeIterator(iterator, signal?)`: Helper to consume AsyncIterator using for-await-of pattern
- Custom matchers: `toBeInState(state)`, `toHaveThrownError(ErrorClass, metadata)`

## Implementation Approach (DRAFT)

High-level build sequence and dependencies - will be refined in Sequence phase.

**Phase 1: Foundation**

- Implement type definitions (PromptBufferItem, PromptBufferContents, PromptBufferState, onYieldArgs, config types, error classes)
- Implement constructor with comprehensive validation
- Implement simple accessors (getBufferContents, getBufferLength, getState)
- **Success Indicator:** Constructor validates all config inputs and throws structured errors with proper metadata

**Phase 2: Core Buffer Management**

- Implement #addToBuffer() with capacity validation
- Implement #calculateBatchedLength() helper
- Implement #validateBatchOutputLimit() and #validateSerialOutputLimit()
- Implement addPrompt() and addPrompts() public methods
- Implement clearBuffer()
- **Success Indicator:** Buffer accepts and validates prompts correctly, enforces capacity and output limits for both modes

**Phase 3: Promise Signaling**

- Implement #resetDataReadyPromise()
- Implement onDataAvailable() public API
- Wire promise signaling into #addToBuffer()
- **Success Indicator:** Multiple concurrent onDataAvailable() calls resolve simultaneously when data arrives

**Phase 4: Iterator Implementation**

- Implement #createGenerator() with while loop and dataReadyPromise await
- Implement #performYield(), #processBatchYield(), #processSerialYield()
- Implement [Symbol.asyncIterator]() with wrapper proxy
- **Success Indicator:** Iterator yields formatted output correctly in both batch and serial modes

**Phase 5: Lifecycle Management**

- Implement #triggerDispose() wrapper
- Implement dispose() with full cleanup sequence
- Implement onCleanupComplete()
- Wire abort signal handling into [Symbol.asyncIterator]()
- Wire finally block into #createGenerator()
- **Success Indicator:** Clean shutdown on abort preserves buffer state, all resources released

**Phase 6: Yield Recovery**

- Implement restoreLastYield() with cache management
- Wire yield cache updates into #performYield()
- **Success Indicator:** Last yielded prompts can be restored and re-yielded correctly

**Phase 7: SDK Integration & Testing**

- Create formatOutput function for SDK integration
- Validate PromptBuffer<SDKUserMessage> compiles
- Run integration tests with actual SDK
- Validate success criteria from requirements
- **Success Indicator:** All success criteria pass, SDK consumes prompts correctly

**Dependencies:**

- Phase 2 depends on Phase 1 (needs types and constructor)
- Phase 3 depends on Phase 2 (promise signaling integrated with buffer mutation)
- Phase 4 depends on Phase 3 (iterator awaits promise from Phase 3)
- Phase 5 depends on Phase 4 (cleanup interacts with generator)
- Phase 6 depends on Phase 4 (yield recovery uses yield methods)
- Phase 7 depends on all previous phases (end-to-end validation)
