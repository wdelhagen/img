# WORKING

## Open Items

**[REVIEW DOCUMENT: See plan/prompt-buffer/reviews/architecture-reviewer-20251011.md for detailed analysis, trade-offs, and recommendations]**

- none

## Pending Requirements Updates

- none

## Spikes

- `plan/prompt-buffer/spikes/spike-generator-return-behavior.md` - Empirical testing of async generator `.return()` and `.throw()` behavior (v2-v5 tests), revealed queued termination and code execution after await, led to manual AsyncIterator decision

## Decisions Made

- **Manual AsyncIterator Implementation** (2025-10-11): Use manual AsyncIterator implementation instead of async generator function. Rationale: Spike `spike-generator-return-behavior.md` revealed generators hide complex behavior (queued termination via `.return()`, code execution continues after await points even during cleanup). Manual implementation provides direct control over `return()` and `throw()` methods, simpler state management with explicit loop control, and single cleanup path without generator suspension point complications.

## Research and References

**Prompt Buffer Requirements Specification:** `plan/prompt-buffer/requirements-prompt-buffer.md` (this component)
**ClaudeSession Design Specification:** `plan/claude-session/design-claude-session.md` (parent component)
**SDK Patterns:** `plan/claude-session/research/ref-sdk-patterns.md`

---

# DESIGN: PromptBuffer

## Objective

Design a generic PromptBuffer component that safely manages concurrent user prompt inputs and delivers them to consumers via AsyncIterator interface. The design implements a single `PromptBuffer<T>` class with two operational modes (batch and serial) configured via discriminated union types, using manual AsyncIterator implementation for direct control over termination behavior. The component is consumer-agnostic, using a configurable `formatOutput` function to transform concatenated prompt strings into any output format. The design ensures conversational coherence through synchronous yield processing, comprehensive error handling with structured error classes, and complete lifecycle management including abort handling and resource cleanup. A reference implementation demonstrates integration with the Claude Code TypeScript SDK.

## Dependencies

- **TypeScript**: ES2024 lib support required for `Promise.withResolvers()`
- **Runtime**: Node.js with ES2022+ (async/await, async iterators)

## Technical Assumptions

- **Single consumer**: One consumer iterates via `[Symbol.asyncIterator]()`. Multiple calls throw `PromptBufferStateError`.
- **AsyncIterator termination**: Consumer calls `.return()` method (explicit or via `break` in `for await`) to trigger cleanup. Manual iterator implementation provides immediate cleanup control.
- **Promise resolution**: `dataReadyPromise` waiters must be resolved with error on abort to wake any pending `onDataAvailable()` calls.
- **Synchronous execution**: JavaScript single-threaded execution prevents race conditions in synchronous methods (`addPrompt`, `_processYield`).
- **Error propagation**: Errors in `formatOutput` or `onYield` propagate to iterator consumer, transition to terminated state, cleanup runs once.

## Architecture Approach

**Generic Design with Mode Configuration**: Generic type parameter `T` represents the output format. Single `PromptBuffer<T>` class supports two operational modes (batch and serial) via discriminated union configuration types (`SerialConfig<T>` | `BatchConfig<T>`). Mode-specific logic handled via private methods. Consumer provides `formatOutput: (content: string) => T` function to define output format.

**Key Architectural Decisions:**

1. **Single-location buffer mutation and promise lifecycle**: ONLY `_addToBuffer()` mutates the buffer and resets the promise (plus initial setup in constructor), and only on empty → non-empty transition.
2. **Synchronous public mutators and mode-specific methods**: `addPrompt()`, `_addToBuffer()`, `_processBatchYield()`, and `_processSerialYield()` must be synchronous. JavaScript single-threaded execution prevents interleaving and ensures buffer consistency when onYield throws.
3. **Manual AsyncIterator with FIFO Queue**: Implement AsyncIterator interface directly by returning object with `next()`, `return()`, and `throw()` methods. Pending `next()` calls queued in FIFO order and processed by `_processNextQueue()` worker. Provides direct control over termination, guaranteed FIFO ordering for concurrent consumers, and simpler state management without generator suspension points.
4. **Generic output type**: Component is generic over `T`, specified by consumer via `formatOutput` function. PromptBuffer manages strings internally, transforms only at yield time. Enables reuse with any consumer (SDK, custom formats, etc.)
5. **Promise with stored resolvers**: Internal data availability signaling uses promise with resolvers stored in class properties, same instance for all concurrent callers
6. **Single cleanup execution**: Each trigger checks `lifecycleState` before calling `performCleanup()`. Once `performCleanup()` transitions state to aborted/terminated, subsequent triggers skip cleanup. No reliance on idempotency - cleanup called exactly once.
7. **Yield recovery cache**: Cache original PromptBufferItem[] before buffer mutation in mode-specific yield methods (`_processBatchYield()` or `_processSerialYield()`). Each yield resets `_lastYieldRestored` flag to false and updates cache. restoreLastYield() checks flag for idempotency - if true, returns immediately without re-restoring. This enables interruption recovery while maintaining idempotent behavior for repeated restoration calls.
8. **Prescriptive code patterns**: This design provides exact code for critical sections due to intricate async coordination (iterators, promises, abort signals). Implementation MUST start with the exact patterns shown. If tests reveal issues, adjust the implementation and update this design—working code takes precedence over original design.

## API Reference

### Type Definitions

```typescript
// Buffer item structure
type PromptBufferItem = {
  prompt: string;
  id?: string;
};

// Buffer contents type
type PromptBufferContents = PromptBufferItem[];

// Lifecycle state
type PromptBufferState = "active" | "aborted" | "terminated";

// Internal data ready result (never rejects - resolves with true or Error)
type DataReadyResult = true | Error;

// onYield callback arguments (generic over output type T)
type onYieldArgs<T> = {
  output: T;
  items: PromptBufferItem[];
};

// Logger interface
interface Logger {
  debug(message: string, data?: any): void;
  warn(message: string, data?: any): void;
  error(message: string, data?: any): void;
}
```

### Config Types

```typescript
type SerialConfig<T> = {
  mode: "serial";
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
};

type BatchConfig<T> = {
  mode: "batch";
  separator: string;
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
};

type PromptBufferConfig<T> = SerialConfig<T> | BatchConfig<T>;
```

### PromptBuffer

```typescript
class PromptBuffer<T> {
  constructor(config: PromptBufferConfig<T>);

  // Public methods
  addPrompt(item: PromptBufferItem): void;
  addPrompts(items: PromptBufferItem[]): void;
  getBufferContents(): PromptBufferContents;
  getBufferLength(): number;
  clearBuffer(): PromptBufferContents;
  onDataAvailable(): Promise<void>;
  getState(): PromptBufferState;
  restoreLastYield(): boolean;
  dispose(): void;
  onCleanupComplete(): Promise<unknown>;
  [Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>;
}
```

### Error Classes

```typescript
class PromptBufferValidationError extends Error {
  readonly errors: string[];
  constructor(errors: string[]);
}

class PromptBufferCapacityError extends Error {
  readonly currentLength: number;
  readonly maxBufferLength: number;
  constructor(currentLength: number, maxBufferLength: number);
}

class PromptBufferOutputLimitError extends Error {
  readonly attemptedLength: number;
  readonly maxOutputLength: number;
  constructor(attemptedLength: number, maxOutputLength: number);
}

class PromptBufferStateError extends Error {
  readonly state: PromptBufferState;
  constructor(state: PromptBufferState, message: string);
}

class PromptBufferAbortError extends Error {
  readonly reason?: unknown;
  constructor(reason?: unknown);
}
```

## Data Model / Core State Definition

### Internal State

The component maintains in-memory state only (no persistence):

```typescript
// Internal state structure (PromptBuffer)
protected readonly _buffer: PromptBufferContents;  // FIFO queue, preserved on abort/termination
protected readonly config: Readonly<PromptBufferConfig<T>>;  // Immutable configuration
protected readonly formatOutput: (content: string) => T;  // Transform function for output format
protected readonly logger: Logger;  // Logger instance (no-op if not provided in config)
protected readonly onYield?: (args: onYieldArgs<T>) => void;  // Callback invoked after transformation, before yield

// Lifecycle state
protected lifecycleState: PromptBufferState;  // Current state
protected abortSignal?: AbortSignal;  // Abort state reference
protected abortListener?: () => void;  // Abort listener reference for cleanup
protected terminationError?: Error;  // Termination error
protected returnValue?: any;  // Value passed to return() for consistent final results

// Iterator control
private _iteratorStarted: boolean;  // Prevents multiple iterator initialization
private yieldResolverQueue: Array<(value: IteratorResult<T>) => void>;  // FIFO queue of resolvers for pending next() calls
private processingQueue: boolean;  // Prevents concurrent queue processing

// Yield recovery cache
private lastYieldCache: PromptBufferContents | null;  // Cached items from last yield for restoration, null if nothing yielded yet
private _lastYieldRestored: boolean;  // Flag indicating if lastYieldCache has been restored (reset on each new yield)

// Promise management for data availability (internal - never rejects)
private dataReadyPromise: Promise<DataReadyResult> | null;  // Resolves with true (data available) or Error (abort/termination)
private resolveDataReady: ((value: DataReadyResult) => void) | null;  // Nulled after resolution

// Promise management for cleanup completion
private cleanupCompletePromise: Promise<unknown> | null;  // Cleanup completion signal
private resolveCleanupComplete: ((value: unknown) => void) | null;
```

## Implementation Details

**Prescriptive Code Patterns**: These patterns address intricate async coordination. Start with exact code, validate with tests, then refine. Update design if implementation diverges - working code takes precedence.

**Critical Requirements:**

- **Resolve-based promise pattern (HARD RULE):** dataReadyPromise NEVER rejects - it resolves with `true` (data available) or `Error` (abort/termination). This simplifies iterator.next() error handling - check if result is Error to determine termination.
- **Single-location buffer mutation and promise lifecycle (HARD RULE):** ONLY `_addToBuffer()` mutates the buffer and calls `_resetDataReadyPromise()` (plus initial setup in constructor). `_addToBuffer()` captures wasEmpty BEFORE mutation, validates capacity and output limits, mutates buffer, then ONLY resets promise on empty → non-empty transition. This single-location pattern prevents race conditions and memory leaks from orphaned promises.
- **Split promise strategy:** Internal dataReadyPromise (never rejects) vs external onDataAvailable() (rejects on error). onDataAvailable() wraps the internal promise and transforms Error results into rejections for idiomatic external API.
- **Iterator.next() structure:** Check lifecycleState and signal, await dataReadyPromise, check if result is Error to determine termination, process and return value
- **Synchronous yield processing:** Mode-specific yield methods (`_processBatchYield()` and `_processSerialYield()`) must be synchronous (no await/yield). Prevents buffer corruption if onYield callback throws - buffer must remain unchanged on error.
- **Single cleanup execution:** All termination triggers check `lifecycleState` before calling `performCleanup()`. Once state transitions, subsequent calls skip cleanup.

### Lifecycle States and State Transitions

**State Machine:**

- `active` → [`aborted` | `terminated`] (one-way)
- `_iteratorCreated` flag prevents multiple iterator initialization
- All transitions go through performCleanup() with state check

**State Transitions:**

| From State | Trigger                    | To State   | Action                              | Location                 |
| ---------- | -------------------------- | ---------- | ----------------------------------- | ------------------------ |
| (initial)  | Constructor completes      | active     | Initialize properties               | Constructor              |
| active     | `[Symbol.asyncIterator]()` | active     | Return iterator object              | [Symbol.asyncIterator]() |
| active     | AbortSignal fires          | aborted    | performCleanup('aborted')           | Abort listener           |
| active     | `iterator.return()`        | aborted    | performCleanup('aborted')           | iterator.return()        |
| active     | `dispose()`                | aborted    | performCleanup('aborted')           | dispose()                |
| active     | Error in iterator.next()   | terminated | performCleanup('terminated')        | iterator.next() catch    |
| active     | `iterator.throw()`         | terminated | performCleanup('terminated'), throw | iterator.throw()         |
| aborted    | `dispose()`                | aborted    | No-op (state check skips cleanup)   | dispose()                |
| terminated | `dispose()`                | terminated | No-op (state check skips cleanup)   | dispose()                |

**Blocked Operations (throw PromptBufferStateError):**

| State                        | Operation                  | Location                       |
| ---------------------------- | -------------------------- | ------------------------------ |
| active (and iterator exists) | `[Symbol.asyncIterator]()` | [Symbol.asyncIterator]() check |
| aborted                      | `[Symbol.asyncIterator]()` | [Symbol.asyncIterator]() check |
| terminated                   | `[Symbol.asyncIterator]()` | [Symbol.asyncIterator]() check |
| aborted                      | `addPrompt()`              | addPrompt() check              |
| terminated                   | `addPrompt()`              | addPrompt() check              |
| aborted                      | `onDataAvailable()`        | onDataAvailable() check        |
| terminated                   | `onDataAvailable()`        | onDataAvailable() check        |

**Error Handling (No State Change):**

Validation errors (PromptBufferValidationError, PromptBufferCapacityError, PromptBufferOutputLimitError) thrown by public methods do NOT change state:

- State remains `active`
- Buffer unchanged (validation happens before mutation)
- Caller can retry or handle error

**Edge Cases:**

- `iterator.throw()` on terminated iterator: Error propagates to caller
- `performCleanup()` with state check: Subsequent calls skip cleanup (state already aborted/terminated)

### Resource Cleanup Matrix

All resources must be properly cleaned up on abort or termination. The cleanup logic is centralized in `performCleanup()` which is called by all termination triggers after checking `lifecycleState`. The table below lists all resources requiring cleanup. See `performCleanup()` method implementation for execution order and code.

| Resource                 | Terminal State              | Cleanup Action                                                                         | Purpose                                                                                                 |
| ------------------------ | --------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `abortListener`          | aborted, terminated         | `abortSignal.removeEventListener('abort', abortListener)`; `abortListener = undefined` | Prevent memory leaks from dangling event listeners                                                      |
| `abortSignal`            | aborted, terminated         | `abortSignal = undefined`                                                              | Release signal reference for garbage collection                                                         |
| `yieldResolverQueue`     | aborted, terminated         | Resolve all pending items with `{done: true, value: returnValue}`                      | Wake all waiting next() callers with consistent final state                                             |
| `dataReadyPromise`       | aborted, terminated         | `resolveDataReady(error)`                                                              | Wake any waiting \_processNextQueue() by resolving with Error (prevents hanging waiters, never rejects) |
| `resolveDataReady`       | aborted, terminated         | `resolveDataReady = null`                                                              | Prevent stale resolver calls after cleanup                                                              |
| `cleanupCompletePromise` | aborted, terminated         | `resolveCleanupComplete(terminationError \|\| returnValue)`                            | Notify external observers that cleanup finished                                                         |
| `resolveCleanupComplete` | aborted, terminated         | `resolveCleanupComplete = null`                                                        | Prevent stale resolver calls after cleanup completes                                                    |
| `lifecycleState`         | active → aborted/terminated | Transition to `'aborted'` or `'terminated'`                                            | Prevent duplicate cleanup calls                                                                         |
| `_buffer`                | aborted, terminated         | **PRESERVED** - no cleanup                                                             | Buffer contents maintained for inspection after termination                                             |

### `Constructor`

**Signature:** `constructor(config: PromptBufferConfig<T>)`

**Behavior:**

```typescript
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
this.config = Object.freeze({ ...config });

// Extract and store formatOutput function as direct property
this.formatOutput = config.formatOutput;

// Initialize logger (no-op if not provided)
this.logger = config.logger || {
  debug: () => {},
  warn: () => {},
  error: () => {},
};

// Extract and store onYield callback as direct property
this.onYield = config.onYield;

// Initialize buffer
this._buffer = [];

// Initialize lifecycle state
this.lifecycleState = "active";

// Initialize iterator control
this._iteratorStarted = false;
this.yieldResolverQueue = [];
this.processingQueue = false;

// Initialize yield recovery cache
this.lastYieldCache = null;
this._lastYieldRestored = false;

// Setup initial data ready promise (includes both resolve and reject)
this._resetDataReadyPromise();

// Setup cleanup complete promise
const { promise: cleanupPromise, resolve: cleanupResolve } =
  Promise.withResolvers<unknown>();
this.cleanupCompletePromise = cleanupPromise;
this.resolveCleanupComplete = cleanupResolve;

// Initialize other properties
this.abortSignal = undefined;
this.abortListener = undefined;
this.terminationError = undefined;
```

### `_resetDataReadyPromise()`

**CRITICAL:** ONLY `_addToBuffer()` calls this method (plus initial setup in constructor). This method atomically resolves the current promise with `true` (waking any waiters) then creates a new promise. This ensures resolved promises are cleaned up before new ones are created, preventing memory leaks.

**Never Rejects:** The promise always resolves - either with `true` (data available) or an `Error` object (abort/termination). This ensures `_processNextQueue()` can distinguish between data availability and termination.

```typescript
private _resetDataReadyPromise(): void {
  // Resolve current promise with true (data available)
  if (this.resolveDataReady) {
    this.resolveDataReady(true);
    this.logger.debug("Data available signal sent");
  }

  // Create new promise for next wait
  const { promise, resolve } = Promise.withResolvers<DataReadyResult>();
  this.dataReadyPromise = promise;
  this.resolveDataReady = resolve;
}
```

### `_addToBuffer()`

**Signature:** `protected _addToBuffer(data: PromptBufferItem[], operation: 'push' | 'unshift'): void`

**CRITICAL:** This is the ONLY method that mutates the buffer and calls `_resetDataReadyPromise()`. All buffer mutations must go through this method to ensure consistent promise lifecycle management.

**Efficient Promise Signaling:** Only resets promise on empty → non-empty transition, avoiding unnecessary promise churn.

**Behavior:**

```typescript
// Capture state BEFORE mutation
const wasEmpty = this._buffer.length === 0;

// Check capacity
const newTotal = this._buffer.length + data.length;
if (newTotal > this.config.maxBufferLength) {
  throw new PromptBufferCapacityError(newTotal, this.config.maxBufferLength);
}

// Validate output limits (mode-specific)
if (this.config.mode === "batch") {
  this._validateBatchOutputLimit(data);
} else {
  this._validateSerialOutputLimit(data);
}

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
```

### `addPrompt()`

**Signature:** `addPrompt(item: PromptBufferItem): void`

**CRITICAL:** Must delegate to `_addToBuffer()` for buffer mutation and promise signaling - if this doesn't happen, `_processNextQueue()` hangs forever.

**Behavior:**

```typescript
// Check state
if (this.lifecycleState !== "active") {
  throw new PromptBufferStateError(
    this.lifecycleState,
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
this._addToBuffer([item], "push");
```

**Errors:**

- `PromptBufferValidationError`: Invalid inputs (includes array of all validation errors)
- `PromptBufferCapacityError`: From `_addToBuffer()` - buffer at `maxBufferLength`
- `PromptBufferOutputLimitError`: From `_addToBuffer()` → `_validateOutputLimit()` validation
- `PromptBufferStateError`: Called after abort/termination

### `addPrompts()`

**Signature:** `addPrompts(items: PromptBufferItem[]): void`

**Atomic Batch Operation:** Validates all items before adding any to buffer (all-or-nothing semantics).

**Behavior:**

```typescript
// Check state
if (this.lifecycleState !== "active") {
  throw new PromptBufferStateError(
    this.lifecycleState,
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
this._addToBuffer(items, "push");
```

**Errors:**

- `PromptBufferValidationError`: Invalid inputs, empty array (includes array of all validation errors)
- `PromptBufferCapacityError`: From `_addToBuffer()` - batch would exceed `maxBufferLength`
- `PromptBufferOutputLimitError`: From `_addToBuffer()` → `_validateOutputLimit()` validation
- `PromptBufferStateError`: Called after abort/termination

### `onDataAvailable()`

**Signature:** `onDataAvailable(): Promise<void>`

**Returns:** Promise that resolves when buffer has data, or rejects on abort/termination

**Split Promise Strategy:** Internal dataReadyPromise never rejects (resolves with `true` or `Error`), but this external API transforms Error results into rejections for idiomatic promise semantics.

**Behavior:**

```typescript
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
return this.dataReadyPromise.then((result) => {
  if (result instanceof Error) {
    // Internal promise resolved with error - external API must reject
    return Promise.reject(result);
  }
  // Internal promise resolved with true - data available
  return;
});
```

### `clearBuffer()`

**Signature:** `clearBuffer(): PromptBufferContents`

**Returns:** Copy of cleared buffer contents

**Behavior:**

```typescript
// Early return if buffer already empty
if (this._buffer.length === 0) {
  return [];
}

// Copy buffer contents
const contents = [...this._buffer];

// Clear buffer
this._buffer.length = 0;

return contents;
```

**Use Cases:** Reset buffer during active state, or free memory after abort/termination.

### `getBufferContents()`

**Returns:** `[...this._buffer]` (defensive copy to prevent external mutation)

### `getBufferLength()`

**Returns:** `this._buffer.length`

### `getState()`

**Returns:** `this.lifecycleState`

### `restoreLastYield()`

**Signature:** `restoreLastYield(): boolean`

**Returns:** `true` if cached items restored or already restored, `false` if nothing to restore

**Behavior:**

```typescript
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

// Check if already restored
if (this._lastYieldRestored) {
  return true;
}

// Delegate to _addToBuffer for capacity check, output validation, mutation, and signaling
this._addToBuffer(this.lastYieldCache, "unshift");

// Mark as restored
this._lastYieldRestored = true;

return true;
```

**Errors:**

- `PromptBufferStateError`: Called after abort/termination
- `PromptBufferCapacityError`: From `_addToBuffer()` - restoring would exceed `maxBufferLength`
- `PromptBufferOutputLimitError`: From `_addToBuffer()` → `_validateOutputLimit()` validation

### `dispose()`

**Signature:** `dispose(): void`

**Purpose:** Initiates cleanup when instance no longer needed. Safe to call multiple times (idempotent via lifecycleState check in performCleanup).

**Behavior:**

```typescript
// Direct cleanup call - performCleanup() handles state check
this.performCleanup();
```

### `onCleanupComplete()`

**Signature:** `onCleanupComplete(): Promise<unknown>`

**Promise Resolution:** Created in constructor, resolved exactly once by `performCleanup()` with `signal.reason` (abort) or `terminationError` (termination). If iterator never starts, resolves immediately with `undefined`.

**Returns:** Promise that resolves when cleanup finishes (or immediately if iterator never started)

**Behavior:**

```typescript
// If iterator never started, resolve immediately (no cleanup needed)
if (!this._iteratorStarted) {
  return Promise.resolve(undefined);
}

return this.cleanupCompletePromise;
```

### `[Symbol.asyncIterator]()`

**Signature:** `[Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>`

**Returns:** AsyncIterator object with `next()`, `return()`, and `throw()` methods

**Single Invocation:** Can only be called once per buffer instance. Subsequent calls throw `PromptBufferStateError`.

**FIFO Queue Management:** Pending `next()` calls are queued and processed in FIFO order by `_processNextQueue()` worker.

**Behavior:**

```typescript
// Check can only start once
if (this._iteratorStarted) {
  throw new PromptBufferStateError(
    this.lifecycleState,
    "Iterator already started"
  );
}

this._iteratorStarted = true;

// Store signal reference
this.abortSignal = signal;

// Handle pre-aborted signal
if (signal?.aborted) {
  // Store signal reason and perform cleanup
  this.returnValue = signal.reason;
  this.performCleanup();
  // Fall through - iterator methods already handle closed state correctly
} else if (signal) {
  // Register abort listener for future abort
  this.abortListener = () => {
    // Store signal reason as return value for consistency
    this.returnValue = signal.reason;
    // Trigger cleanup - will resolve pending next() calls with returnValue
    this.performCleanup();
  };
  signal.addEventListener("abort", this.abortListener);
}

// Return iterator object with explicit methods
return {
  next: async (): Promise<IteratorResult<T>> => {
    // Check state immediately - if closed, return consistent final value
    if (this.lifecycleState !== "active") {
      return { done: true, value: this.returnValue };
    }

    // Create deferred promise and add to queue
    const { promise, resolve } = Promise.withResolvers<IteratorResult<T>>();
    this.yieldResolverQueue.push(resolve);

    // Try to process queue immediately
    this._processNextQueue();

    // Return promise that will resolve when this call's turn comes
    return promise;
  },

  return: async (value?: any): Promise<IteratorResult<T>> => {
    // Only store returnValue and trigger cleanup if active
    if (this.lifecycleState === "active") {
      this.returnValue = value;
      this.lifecycleState = "aborted";
      this.performCleanup();
    }

    // Always return stored returnValue (consistency with closed state)
    return { done: true, value: this.returnValue };
  },

  throw: async (error?: any): Promise<IteratorResult<T>> => {
    // Normalize error to Error object
    const normalizedError = error instanceof Error
      ? error
      : new Error(error !== undefined ? String(error) : "Iterator terminated");

    // If already closed, reject the promise
    if (this.lifecycleState !== "active") {
      return Promise.reject(normalizedError);
    }

    // If active, transition to terminated
    this.lifecycleState = "terminated";
    this.terminationError = normalizedError;
    this.performCleanup();
    return { done: true, value: undefined };
  },
};
```

#### Iterator Protocol Methods

**`next()` Method:**

1. Immediately returns `{done: true, value: returnValue}` if not active
2. Creates deferred promise with `Promise.withResolvers()`
3. Adds promise resolver to `yieldResolverQueue` (FIFO)
4. Calls `_processNextQueue()` to start processing if not already running
5. Returns promise that resolves when this call's turn is processed

**`return(value?)` Method:**

1. If active: stores `value` in `returnValue`, transitions to `aborted`, calls `performCleanup()`
2. If not active: no state change
3. Always returns `{done: true, value: returnValue}`

**`throw(error?)` Method:**

1. Normalizes error to Error object (handles undefined, non-Error values)
2. If not active: returns `Promise.reject(normalizedError)`
3. If active: transitions to `terminated`, stores `normalizedError` in `terminationError`, calls `performCleanup()`, returns `{done: true}`

#### Abort Signal Integration

**Event Listener Behavior:** Listener registered during setup fires asynchronously when signal aborts. Stores `signal.reason` in `returnValue` and calls `performCleanup()` directly. State transition and queue draining occur in `performCleanup()`.

### `_processNextQueue()`

**Signature:** `private async _processNextQueue(): Promise<void>`

**Purpose:** Worker method that processes pending `next()` calls from the queue in FIFO order

**Single Processor:** Uses `processingQueue` flag to ensure only one instance runs at a time. Multiple concurrent calls to `_processNextQueue()` are safe - subsequent calls return immediately if processor is already running.

**Behavior:**

```typescript
// Only one processing loop should run at a time
if (this.processingQueue) return;
this.processingQueue = true;

try {
  while (this.yieldResolverQueue.length > 0 && this.lifecycleState === "active") {
    // If buffer has data, process it
    if (this._buffer.length > 0) {
      // Process first queued call
      const resolver = this.yieldResolverQueue.shift()!;

      try {
        // Process yield (mode-specific)
        const output =
          this.config.mode === "batch"
            ? this._processBatchYield()
            : this._processSerialYield();

        resolver({ done: false, value: output });
      } catch (error) {
        // Catch error and close gracefully
        this.lifecycleState = "terminated";
        this.terminationError = error;

        // Resolve this call as done (not reject)
        resolver({ done: true, value: undefined });

        // performCleanup() will drain remaining queue items
        this.performCleanup();
        return;
      }
    }

    // If buffer empty, wait for data
    if (this._buffer.length === 0) {
      await this.dataReadyPromise;
    }
  }
} finally {
  this.processingQueue = false;
}
```

**Error Handling:** Processing errors (from `_processBatchYield()`, `_processSerialYield()`, or `onYield` callback) transition to `terminated` state, resolve current pending call with `{done: true}`, then call `performCleanup()` which drains remaining queue items.

**FIFO Guarantee:** Queue items processed in exact order they were added (via `shift()` from front of array). `_addToBuffer()` signals data availability which wakes this processor to handle next queued call.

### `performCleanup()`

**Signature:** `private performCleanup(): void`

**CRITICAL:** Must drain yieldResolverQueue by resolving all pending next() calls with `{done: true, value: returnValue}`. This wakes all waiting consumers with consistent final state.

**CRITICAL:** dataReadyPromise must be resolved with error to wake any waiting `_processNextQueue()` calls. The promise NEVER rejects - it resolves with an Error object.

**CRITICAL:** performCleanup() must be safe to call multiple times - all nullable properties checked before use, safe to call in any state (pre-started iterator, post-termination, etc.).

Called from iterator methods (`return()`, `throw()`), `_processNextQueue()` error handler, abort listener, and `dispose()`.

**Behavior:**

```typescript
// Safety check: transition to aborted if caller didn't set state (abort listener, dispose)
if (this.lifecycleState === "active") {
  this.lifecycleState = "aborted";
}

// Resolve dataReadyPromise with error to wake any waiting callers
// Promise never rejects - resolves with Error object instead
if (this.resolveDataReady) {
  const error =
    this.lifecycleState === "aborted"
      ? new PromptBufferAbortError(this.returnValue)
      : this.terminationError;
  this.resolveDataReady(error);
  this.resolveDataReady = null;
}

// Remove abort event listener to prevent memory leak
if (this.abortSignal && this.abortListener) {
  this.abortSignal.removeEventListener("abort", this.abortListener);
  this.abortListener = undefined;
}
// Null signal reference for garbage collection
this.abortSignal = undefined;

// Drain pending next() queue
while (this.yieldResolverQueue.length > 0) {
  const resolver = this.yieldResolverQueue.shift()!;
  resolver({ done: true, value: this.returnValue });
}

// Resolve cleanup promise with error or returnValue
this.resolveCleanupComplete(this.terminationError || this.returnValue);
this.resolveCleanupComplete = null;
```

## Mode-Specific Implementations

The single PromptBuffer class uses private methods to handle mode-specific behavior. Methods check `config.mode` and branch to appropriate logic.

### `_calculateBatchedLength()`

**Signature:** `private _calculateBatchedLength(): number`

**Purpose:** Helper method for batch mode to calculate total length including separators

**Returns:** Total length of all buffered prompts including separators

**Behavior:**

```typescript
if (this._buffer.length === 0) return 0;

const promptsLength = this._buffer.reduce(
  (sum, item) => sum + item.prompt.length,
  0
);
// TypeScript knows config has separator in batch mode
const separator = (this.config as BatchConfig<T>).separator;
const separatorsLength = (this._buffer.length - 1) * separator.length;
return promptsLength + separatorsLength;
```

### `_validateBatchOutputLimit()`

**Signature:** `private _validateBatchOutputLimit(data: PromptBufferItem[]): void`

**Purpose:** Validate concatenated total length for batch mode

**Behavior:**

```typescript
const currentBatchedLength = this._calculateBatchedLength();
const newDataLength = data.reduce((sum, item) => sum + item.prompt.length, 0);

const separator = (this.config as BatchConfig<T>).separator;
const currentBufferSeparators = currentBatchedLength > 0 ? separator.length : 0;
const newDataSeparators = (data.length - 1) * separator.length;

const totalLength =
  currentBatchedLength +
  currentBufferSeparators +
  newDataLength +
  newDataSeparators;

if (totalLength > this.config.maxOutputLength) {
  throw new PromptBufferOutputLimitError(
    totalLength,
    this.config.maxOutputLength
  );
}
```

### `_validateSerialOutputLimit()`

**Signature:** `private _validateSerialOutputLimit(data: PromptBufferItem[]): void`

**Purpose:** Validate each individual prompt length for serial mode

**Behavior:**

```typescript
for (let i = 0; i < data.length; i++) {
  const prompt = data[i].prompt;
  if (prompt.length > this.config.maxOutputLength) {
    throw new PromptBufferOutputLimitError(
      prompt.length,
      this.config.maxOutputLength
    );
  }
}
```

### `_performYield()`

**Signature:** `private _performYield(itemsToYield: PromptBufferItem[], content: string): T`

**Purpose:** Common yield sequence - format output, invoke callback, update cache

**Synchronous Requirement:** Must be synchronous (no await/yield)

**Parameters:**

- `itemsToYield` - Items being yielded (for onYield callback and cache)
- `content` - String content to format (batch: concatenated, serial: single prompt)

**Returns:** Formatted output ready to yield to consumer

**Behavior:**

```typescript
const output = this.formatOutput(content);
this.onYield?.({ output, items: itemsToYield });

// Reset restoration flag and update cache
this._lastYieldRestored = false;
this.lastYieldCache = itemsToYield;

return output;
```

### `_processBatchYield()`

**Signature:** `private _processBatchYield(): T`

**Purpose:** Concatenate all buffer items with separator and yield

**Synchronous Requirement:** Must be synchronous (no await/yield)

**Returns:** Formatted output ready to yield to consumer

**Behavior:**

```typescript
const separator = (this.config as BatchConfig<T>).separator;
const content = this._buffer.map((item) => item.prompt).join(separator);
const items = [...this._buffer];

const output = this._performYield(items, content);
this._buffer.length = 0;

return output;
```

### `_processSerialYield()`

**Signature:** `private _processSerialYield(): T`

**Purpose:** Take first buffer item and yield

**Synchronous Requirement:** Must be synchronous (no await/yield)

**Returns:** Formatted output ready to yield to consumer

**Behavior:**

```typescript
const item = this._buffer[0];

const output = this._performYield([item], item.prompt);
this._buffer.shift();

return output;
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

---

## Test Strategy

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
- **Scenario:** dataReadyPromise resolved, `_processNextQueue()` consumes data, new onDataAvailable() call - verify new promise instance created by `_addToBuffer()` (not by clearBuffer or other methods)
- **Edge Case:** dataReadyPromise rejected in cleanup, onDataAvailable() called again - verify returns same rejected promise, rejectDataReady is null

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

- **Scenario:** Complete lifecycle (active → aborted) - verify AbortSignal listener removed, yieldResolverQueue drained, no dangling references
- **Scenario:** Complete lifecycle (active → terminated) - verify cleanup completes, yieldResolverQueue drained, onCleanupComplete() resolves
- **Edge Case:** Rapid abort/cleanup cycles - verify no listener accumulation, no memory leaks, queue properly drained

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

**Concurrency Test Pattern:**

```typescript
// Execute concurrent operations
const operations = Array.from({ length: 15 }, (_, i) =>
  delay(i * 3).then(() => buffer.addPrompt(`prompt-${i}`, i))
);
await Promise.all(operations);

// Verify results
expect(buffer.getBufferLength()).toBe(15);
expect(buffer.getBufferContents().map(item => item.id))
  .toEqual(['0', '1', '2', ...]);  // FIFO order
```
