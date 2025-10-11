# WORKING

## Open Items

- none

## Pending Requirements Updates

- none

## Spikes

- none

## Decisions Made

- none

## Research and References

**SDK Patterns:** `plan/research/ref-sdk-patterns.md`

- Confirms AsyncIterable contract and SDK behavior with async generators
- ClaudeSession provides formatOutput function to create SDK message structure

**Requirements Specification:** `plan/prompt-buffer/requirements-prompt-buffer.md`

- See requirements specification for complete objective, scope, assumptions, dependencies, and success criteria

---

# DESIGN: PromptBuffer

## Objective

Design a generic PromptBuffer component that safely manages concurrent user prompt inputs and delivers them to consumers via AsyncIterator interface. The design implements two concrete classes (`BatchedPromptBuffer<T>` and `SerialPromptBuffer<T>`) extending from `AbstractPromptBuffer<T>` base class, using async generator pattern for AsyncIterator implementation. The component is consumer-agnostic, using a configurable `formatOutput` function to transform concatenated prompt strings into any output format. The design ensures conversational coherence through synchronous yield processing, comprehensive error handling with structured error classes, and complete lifecycle management including abort handling and resource cleanup. A reference implementation demonstrates integration with the Claude Code TypeScript SDK.

## Architecture Approach

**Generic Design with Template Method**: Generic type parameter `T` represents the output format. Shared logic consolidated in `AbstractPromptBuffer<T>` base class. Concrete classes `BatchedPromptBuffer<T>` and `SerialPromptBuffer<T>` override output validation and yield processing. Consumer provides `formatOutput: (content: string) => T` function to define output format.

**Key Architectural Decisions:**

1. **Single-location buffer mutation and promise lifecycle**: ONLY `_addToBuffer()` mutates the buffer and resets the promise (plus initial setup in constructor), and only on empty → non-empty transition.
2. **Synchronous public mutators and abstract methods**: `addPrompt()`, `_addToBuffer()`, and `_processYield()` must be synchronous. JavaScript single-threaded execution prevents interleaving and ensures buffer consistency when onYield throws.
3. **Async generator**: Simplifies AsyncIterator protocol, handles cleanup automatically via `finally` blocks
4. **Generic output type**: Component is generic over `T`, specified by consumer via `formatOutput` function. PromptBuffer manages strings internally, transforms only at yield time. Enables reuse with any consumer (SDK, custom formats, etc.)
5. **Promise with stored resolvers**: Internal data availability signaling uses promise with resolvers stored in class properties, same instance for all concurrent callers
6. **Single cleanup path**: performCleanup() is the only method that transitions to "aborted" state. Event listeners and external triggers call generator.return() which executes performCleanup() in the finally block.
7. **Defensive, idempotent cleanup**: performCleanup() checks all nullable properties before use, safe to call multiple times or in any state (pre-started generator, post-termination, etc.)
8. **Yield recovery cache**: Cache original PromptBufferItem[] before buffer mutation in `_processYield()`. restoreLastYield() detects if cached items are still in buffer (already restored) or missing (need restoration) by comparing IDs. Each new yield replaces cache. This enables interruption recovery while maintaining idempotent behavior for repeated restoration calls.
9. **Prescriptive code patterns**: This design provides exact code for critical sections due to intricate async coordination (generator, promises, abort signals). Implementation MUST start with the exact patterns shown. If tests reveal issues, adjust the implementation and update this design—working code takes precedence over original design.

## API Reference

### Type Definitions

```typescript
// Buffer item structure
type PromptBufferItem = {
  prompt: string;
  id: string;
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
interface AbstractPromptBufferConfig<T> {
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
}

interface BatchedPromptBufferConfig<T> extends AbstractPromptBufferConfig<T> {
  separator: string;
}

type SerialPromptBufferConfig<T> = AbstractPromptBufferConfig<T>;
```

### AbstractPromptBuffer

```typescript
abstract class AbstractPromptBuffer<T> {
  constructor(config: AbstractPromptBufferConfig<T>);

  // Public methods
  addPrompt(prompt: string, id: string | number): void;
  addPrompts(prompts: Array<{ prompt: string; id: string | number }>): void;
  getBufferContents(): PromptBufferContents;
  getBufferLength(): number;
  clearBuffer(): PromptBufferContents;
  onDataAvailable(): Promise<void>;
  getState(): PromptBufferState;
  restoreLastYield(): boolean;
  dispose(): void;
  onCleanupComplete(): Promise<unknown>;
  [Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>;

  // Protected methods (base class implementation)
  protected _addToBuffer(
    data: PromptBufferItem[],
    operation: "push" | "unshift"
  ): void; // MUST BE SYNCHRONOUS

  // Private methods (base class implementation)
  private _validateAndCoercePrompts(
    prompts: Array<{ prompt: string; id: string | number }>
  ): PromptBufferItem[];

  // Abstract methods (implemented by concrete classes)
  protected abstract _validateOutputLimit(data: PromptBufferItem[]): void; // MUST BE SYNCHRONOUS
  protected abstract _processYield(): T; // MUST BE SYNCHRONOUS (returns formatted output for yielding)
}
```

### BatchedPromptBuffer

```typescript
class BatchedPromptBuffer<T> extends AbstractPromptBuffer<T> {
  constructor(config: BatchedPromptBufferConfig<T>);

  // Protected methods
  protected _calculateBatchedLength(): number;
}
```

### SerialPromptBuffer

```typescript
class SerialPromptBuffer<T> extends AbstractPromptBuffer<T> {
  constructor(config: SerialPromptBufferConfig<T>);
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

## Reference Implementation: Claude Code SDK Integration

This section demonstrates how ClaudeSession integrates PromptBuffer with the Claude Code TypeScript SDK.

### SDK Message Type

```typescript
// Claude Code SDK message structure (defined by SDK, validated via ref-sdk-patterns.md)
type SDKUserMessage = {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
};
```

### ClaudeSession Usage

**BatchedPromptBuffer with SDK:**

```typescript
import { BatchedPromptBuffer } from "./prompt-buffer";
import type { SDKUserMessage } from "@anthropic-ai/sdk";

// ClaudeSession creates buffer with SDK-specific formatOutput
const buffer = new BatchedPromptBuffer<SDKUserMessage>({
  formatOutput: (content: string): SDKUserMessage => ({
    type: "user",
    message: {
      role: "user",
      content,
    },
  }),
  separator: "\n\n---\n\n",
  maxOutputLength: 400000,
  maxBufferLength: 100,
  logger: this.logger,
  onYield: ({ output, items }) => {
    this.logger.debug("Yielding to SDK", {
      itemCount: items.length,
      messageType: output.type,
    });
  },
});

// Add prompts
buffer.addPrompt("What is TypeScript?", "prompt-1");
buffer.addPrompt("Explain generics", "prompt-2");

// Consume via SDK
const response = await this.sdk.query({
  prompts: buffer,
  abortSignal: this.abortController.signal,
});
```

**SerialPromptBuffer for testing:**

```typescript
// Test scenario: deterministic prompt delivery
const testBuffer = new SerialPromptBuffer<SDKUserMessage>({
  formatOutput: (content: string): SDKUserMessage => ({
    type: "user",
    message: {
      role: "user",
      content,
    },
  }),
  maxOutputLength: 400000,
  maxBufferLength: 10,
});

// Each prompt yields separately
testBuffer.addPrompt("First prompt", 1);
testBuffer.addPrompt("Second prompt", 2);

for await (const message of testBuffer) {
  // message: SDKUserMessage
  console.log(message.message.content); // "First prompt", then "Second prompt"
}
```

**Alternative Consumer Example:**

```typescript
// Non-SDK consumer: custom message format
type CustomMessage = {
  timestamp: number;
  text: string;
  metadata: { source: string };
};

const customBuffer = new BatchedPromptBuffer<CustomMessage>({
  formatOutput: (content: string): CustomMessage => ({
    timestamp: Date.now(),
    text: content,
    metadata: { source: "user-input" },
  }),
  separator: " ",
  maxOutputLength: 1000,
  maxBufferLength: 50,
});
```

## Data Model / Core State Definition

### Internal State

The component maintains in-memory state only (no persistence):

```typescript
// Internal state structure (AbstractPromptBuffer)
protected readonly _buffer: PromptBufferContents;  // FIFO queue, preserved on abort/termination
protected readonly config: Readonly<AbstractPromptBufferConfig<T>>;  // Immutable configuration
protected readonly formatOutput: (content: string) => T;  // Transform function for output format
protected readonly logger: Logger;  // Logger instance (no-op if not provided in config)
protected readonly onYield?: (args: onYieldArgs<T>) => void;  // Callback invoked after transformation, before yield

// Lifecycle state
protected lifecycleState: PromptBufferState;  // Current state
protected abortSignal?: AbortSignal;  // Abort state reference
protected abortListener?: () => void;  // Abort listener reference for cleanup
protected terminationError?: Error;  // Termination error

// Generator control
private _generatorStarted: boolean;  // Prevents multiple iterator initialization
private generator: AsyncGenerator<T> | null;  // Stored for abort/termination control

// Yield recovery cache
private lastYieldCache: PromptBufferContents | null;  // Cached items from last yield for restoration, null if nothing yielded yet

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

- **Resolve-based promise pattern (HARD RULE):** dataReadyPromise NEVER rejects - it resolves with `true` (data available) or `Error` (abort/termination). This prevents the generator's catch block from triggering on clean aborts, which would incorrectly transition to "terminated" state. The catch block is only for real execution errors (onYield throws, processing fails).
- **Single-location buffer mutation and promise lifecycle (HARD RULE):** ONLY `_addToBuffer()` mutates the buffer and calls `_resetDataReadyPromise()` (plus initial setup in constructor). `_addToBuffer()` captures wasEmpty BEFORE mutation, validates capacity and output limits, mutates buffer, then ONLY resets promise on empty → non-empty transition. This single-location pattern prevents race conditions and memory leaks from orphaned promises.
- **Split promise strategy:** Internal dataReadyPromise (never rejects) vs external onDataAvailable() (rejects on error). onDataAvailable() wraps the internal promise and transforms Error results into rejections for idiomatic external API.
- **Generator loop structure:** while condition must check both lifecycleState and signal to ensure clean shutdown, await dataReadyPromise then check if result is Error to break cleanly without throwing
- **Generator instance storage:** Enables external abort control via .return() and error injection via .throw()
- **Synchronous yield processing:** `_processYield()` must be synchronous (no await/yield). Prevents buffer corruption if onYield callback throws - buffer must remain unchanged on error.
- **Idempotent cleanup:** performCleanup() must be safe to call multiple times - all nullable properties checked before use, safe to call in any state (pre-started generator, post-termination, etc.)

### Lifecycle States and State Transitions

**State Machine:**

- `active` → [`aborted` | `terminated`] (one-way)
- `_generatorStarted` flag prevents multiple iterator initialization
- All abort transitions go through performCleanup()
- All termination transitions go through generator catch block

**State Transitions:**

| From State | Generator | Trigger                    | To State   | Location                       |
| ---------- | --------- | -------------------------- | ---------- | ------------------------------ |
| (initial)  | null      | Constructor completes      | active     | Constructor                    |
| active     | null      | `[Symbol.asyncIterator]()` | active     | [Symbol.asyncIterator]()       |
| active     | running   | AbortSignal fires          | aborted    | performCleanup()               |
| active     | running   | `generator.return()`       | aborted    | performCleanup()               |
| active     | running   | `dispose()`                | aborted    | dispose() → generator.return() |
| active     | null      | `dispose()`                | aborted    | dispose() → performCleanup()   |
| active     | running   | onYield throws             | terminated | Generator catch block          |
| active     | running   | SDK error during yield     | terminated | Generator catch block          |
| active     | running   | `generator.throw()`        | terminated | Generator catch block          |
| aborted    | null      | `dispose()`                | aborted    | dispose() (idempotent)         |
| terminated | null      | `dispose()`                | terminated | dispose() (idempotent)         |

**Blocked Operations (throw PromptBufferStateError):**

| State      | Generator | Operation                  | Location                       |
| ---------- | --------- | -------------------------- | ------------------------------ |
| active     | running   | `[Symbol.asyncIterator]()` | [Symbol.asyncIterator]() check |
| aborted    | null      | `[Symbol.asyncIterator]()` | [Symbol.asyncIterator]() check |
| terminated | null      | `[Symbol.asyncIterator]()` | [Symbol.asyncIterator]() check |
| aborted    | null      | `addPrompt()`              | addPrompt() check              |
| terminated | null      | `addPrompt()`              | addPrompt() check              |
| aborted    | null      | `onDataAvailable()`        | onDataAvailable() check        |
| terminated | null      | `onDataAvailable()`        | onDataAvailable() check        |

**Error Handling (No State Change):**

Validation errors (PromptBufferValidationError, PromptBufferCapacityError, PromptBufferOutputLimitError) thrown by public methods do NOT change state:

- State remains `active`
- Buffer unchanged (validation happens before mutation)
- Caller can retry or handle error

**Edge Cases:**

- `generator.throw()` on terminated generator: JavaScript throws TypeError (cannot throw on completed generator) - not a state transition
- `performCleanup()` throws: Prevented by defensive null checks and idempotent design

### Resource Cleanup Matrix

All resources must be properly cleaned up on abort or termination. The cleanup logic is centralized in `performCleanup()` which executes in the generator's finally block. The table below lists all resources requiring cleanup. See `performCleanup()` method implementation for execution order and code.

| Resource                 | Terminal State      | Cleanup Action                                                                         | Purpose                                                                                    |
| ------------------------ | ------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `abortListener`          | aborted, terminated | `abortSignal.removeEventListener('abort', abortListener)`; `abortListener = undefined` | Prevent memory leaks from dangling event listeners                                         |
| `abortSignal`            | aborted, terminated | `abortSignal = undefined`                                                              | Release signal reference for garbage collection                                            |
| `dataReadyPromise`       | aborted, terminated | `resolveDataReady(error)`                                                              | Wake any waiting callers by resolving with Error (prevents hanging waiters, never rejects) |
| `resolveDataReady`       | aborted, terminated | `resolveDataReady = null`                                                              | Prevent stale resolver calls after cleanup                                                 |
| `cleanupCompletePromise` | aborted, terminated | `resolveCleanupComplete(signal.reason \|\| terminationError)`                          | Notify external observers that cleanup finished                                            |
| `resolveCleanupComplete` | aborted, terminated | `resolveCleanupComplete = null`                                                        | Prevent stale resolver calls after cleanup completes                                       |
| `lifecycleState`         | active → aborted    | Set to `'aborted'` if still active when cleanup runs                                   | Ensure final state is correct for `.return()` without abort listener                       |
| `generator`              | aborted, terminated | `generator = null`                                                                     | Release generator reference for garbage collection                                         |
| `_buffer`                | aborted, terminated | **PRESERVED** - no cleanup                                                             | Buffer contents maintained for inspection after termination                                |

### `Constructor`

**Signature:** `constructor(config: AbstractPromptBufferConfig)` (or `BatchedPromptBufferConfig` / `SerialPromptBufferConfig`)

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

// BatchedPromptBuffer only
if ("separator" in config) {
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

// Initialize generator control
this._generatorStarted = false;
this.generator = null;

// Initialize yield recovery cache
this.lastYieldCache = null;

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

**Never Rejects:** The promise always resolves - either with `true` (data available) or an `Error` object (abort/termination). This prevents the generator's catch block from triggering on clean aborts.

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

### `_validateAndCoercePrompts()`

**Signature:** `private _validateAndCoercePrompts(prompts: Array<{prompt: string, id: string | number}>): PromptBufferItem[]`

**Purpose:** DRY validation logic for prompt/id format. Validates all prompts and coerces IDs to strings.

**Behavior:**

```typescript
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
```

### `addPrompt()`

**Signature:** `addPrompt(prompt: string, id: string | number): void`

**CRITICAL:** Must delegate to `_addToBuffer()` for buffer mutation and promise signaling - if this doesn't happen, generator hangs forever.

**Behavior:**

```typescript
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
```

**Errors:**

- `PromptBufferValidationError`: Invalid inputs (includes array of all validation errors)
- `PromptBufferCapacityError`: From `_addToBuffer()` - buffer at `maxBufferLength`
- `PromptBufferOutputLimitError`: From `_addToBuffer()` → `_validateOutputLimit()` validation
- `PromptBufferStateError`: Called after abort/termination

### `addPrompts()`

**Signature:** `addPrompts(prompts: Array<{prompt: string, id: string | number}>): void`

**Atomic Batch Operation:** Validates all prompts before adding any to buffer (all-or-nothing semantics).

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
if (!Array.isArray(prompts) || prompts.length === 0) {
  throw new PromptBufferValidationError(["prompts array must not be empty"]);
}

// Validate and coerce all prompts
const validatedPrompts = this._validateAndCoercePrompts(prompts);

// Delegate to base class for capacity check, output validation, mutation, and signaling
this._addToBuffer(validatedPrompts, "push");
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

**Returns:** `true` if cached items are available in buffer (already restored or just restored), `false` if nothing to restore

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
```

**Errors:**

- `PromptBufferStateError`: Called after abort/termination
- `PromptBufferCapacityError`: From `_addToBuffer()` - restoring would exceed `maxBufferLength`
- `PromptBufferOutputLimitError`: From `_addToBuffer()` → `_validateOutputLimit()` validation

### `dispose()`

**Signature:** `dispose(): void`

**Purpose:** Initiates cleanup when iterator never started or instance no longer needed. Safe to call multiple times (idempotent).

**Behavior:**

```typescript
// If generator running, trigger cleanup via .return()
if (this.generator && this.lifecycleState === "active") {
  this.generator.return(); // Generator's finally block calls performCleanup()
} else {
  // Iterator never started or already terminated
  this.performCleanup(); // Direct cleanup call
}
```

### `onCleanupComplete()`

**Signature:** `onCleanupComplete(): Promise<unknown>`

**Promise Resolution:** Created in constructor, resolved exactly once by `performCleanup()` with `signal.reason` (abort) or `terminationError` (termination). If iterator never starts, resolves immediately with `undefined`.

**Returns:** Promise that resolves when cleanup finishes (or immediately if iterator never started)

**Behavior:**

```typescript
// If iterator never started, resolve immediately (no cleanup needed)
if (!this._generatorStarted) {
  return Promise.resolve(undefined);
}

return this.cleanupCompletePromise;
```

### `[Symbol.asyncIterator]()`

**Signature:** `[Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>`

**Returns:** AsyncIterator that yields formatted output of type T to consumer

**Single Invocation:** Can only be called once per buffer instance. Subsequent calls throw `PromptBufferStateError`.

**Generator Storage:** Generator instance stored in `this.generator` for external control via `.return()` (abort) and `.throw()` (error injection).

**Behavior:**

_Pre-checks and Setup:_

```typescript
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
    this.generator.return();
  } else {
    // Register listener for future abort
    this.abortListener = () => {
      this.generator?.return();
    };
    signal.addEventListener("abort", this.abortListener);
  }
}

return this.generator;
```

_Generator Loop:_

The `createGenerator()` private method implements the async generator:

```typescript
private async *createGenerator(signal?: AbortSignal): AsyncGenerator<T> {
  try {
    while (this.lifecycleState === 'active' && !signal?.aborted) {
      // Wait for data - await internal dataReadyPromise (never rejects)
      if (this._buffer.length === 0) {
        const result = await this.dataReadyPromise;

        // If resolved with error (abort/termination), break cleanly without throwing
        if (result instanceof Error) break;
      }

      if (signal?.aborted || this.lifecycleState !== 'active') break;

      // Re-check buffer - clearBuffer() might have been called between promise resolve and wake-up
      if (this._buffer.length === 0) continue;

      const output = this._processYield(); // MUST BE SYNCHRONOUS: computes content, formats output, calls onYield, mutates buffer

      yield output;
    }
  } catch (error) {
    // Transition to terminated state (only for real execution errors: onYield throws, processing fails)
    this.lifecycleState = 'terminated';
    this.terminationError = error;
    throw error;
  } finally {
    // performCleanup() will resolve dataReadyPromise with error to wake any waiting callers
    this.performCleanup();
  }
}
```

#### Iterator Protocol - External Control

**`.return()` - Abort Flow:**

When `.return()` is called on the stored generator (by consumer or abort listener):

1. Generator's finally block executes immediately (bypasses catch block)
2. `performCleanup()` detects `lifecycleState === 'active'` and transitions to `aborted`
3. Buffer contents preserved
4. Returns `{done: true, value: undefined}`

**`.throw(error)` - Error Injection:**

When `.throw(error)` is called on the stored generator:

1. Error injected at next suspension point (await or yield)
2. If in synchronous yield processing (between await and yield), injection waits until yield completes
3. Caught by generator's catch block → transitions to `terminated` state
4. Error stored in `terminationError`
5. Buffer contents preserved
6. Error rethrown to caller
7. Generator's finally block executes (`performCleanup()`)

#### Abort Signal Integration

**Event Listener Behavior:** Listener registered during setup fires asynchronously when signal aborts. Delegates to `.return()` - does not manage state directly. If abort fires during synchronous yield processing, the yield completes before cleanup begins. State transition and dataReadyPromise resolution (with Error) occur in `performCleanup()`.

### `performCleanup()`

**Signature:** `private performCleanup(): void`

**CRITICAL:** dataReadyPromise must be resolved with error to wake any waiting callers. The promise NEVER rejects - it resolves with an Error object. This prevents the generator's catch block from triggering on clean aborts.

**CRITICAL:** performCleanup() must be safe to call multiple times - all nullable properties checked before use, safe to call in any state (pre-started generator, post-termination, etc.).

Called from generator's finally block to ensure cleanup always occurs.

**Behavior:**

```typescript
// Capture abort reason before nulling references
const abortReason = this.abortSignal?.reason;

// If still active, means .return() was called without abort listener
if (this.lifecycleState === "active") {
  this.lifecycleState = "aborted";
}

// Resolve dataReadyPromise with error to wake any waiting callers
// Promise never rejects - resolves with Error object instead
if (this.resolveDataReady) {
  const error =
    this.lifecycleState === "aborted"
      ? new PromptBufferAbortError(abortReason)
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

// Null generator reference for garbage collection
this.generator = null;

// Resolve cleanup promise
if (this.lifecycleState === "aborted") {
  this.resolveCleanupComplete(abortReason);
} else {
  this.resolveCleanupComplete(this.terminationError);
}
this.resolveCleanupComplete = null;
```

## Class-Specific Implementations

The two concrete classes branch here to provide different operational behaviors. Each implements the abstract methods `_addToBuffer()` and `_processYield()` defined in `AbstractPromptBuffer`.

### BatchedPromptBuffer

Concatenates all buffered prompts with separator on each yield.

#### `_calculateBatchedLength()`

**Signature:** `protected _calculateBatchedLength(): number`

**Returns:** Total length of all buffered prompts including separators

**Behavior:**

```typescript
if (this._buffer.length === 0) return 0;

const promptsLength = this._buffer.reduce(
  (sum, item) => sum + item.prompt.length,
  0
);
const separatorsLength =
  (this._buffer.length - 1) * this.config.separator.length;
return promptsLength + separatorsLength;
```

#### `_validateOutputLimit()`

**Signature:** `protected _validateOutputLimit(data: PromptBufferItem[]): void`

**Validation:** Calculate concatenated length of current buffer + new data (with separators), validate against `maxOutputLength`.

**Behavior:**

```typescript
// Calculate current buffer length
const currentBatchedLength = this._calculateBatchedLength();

// Calculate new data length
const newDataLength = data.reduce((sum, item) => sum + item.prompt.length, 0);

// Calculate separators needed:
// - Between current buffer and first new item (if buffer not empty)
// - Between new items
const currentBufferSeparators =
  currentBatchedLength > 0 ? this.config.separator.length : 0;
const newDataSeparators = (data.length - 1) * this.config.separator.length;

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

#### `_processYield()`

**Signature:** `protected _processYield(): T`

**Synchronous Requirement:** Must be synchronous (no await/yield). Prevents buffer corruption if onYield throws - buffer remains unchanged on error.

**Returns:** Formatted output ready to yield to consumer

**Behavior:**

```typescript
// Concatenate all buffer items with separator (read-only)
const content = this._buffer
  .map((item) => item.prompt)
  .join(this.config.separator);

// Copy items for callback (read-only)
const items = [...this._buffer];

// Transform content into output format
const output = this.formatOutput(content);

// Call onYield callback with transformed output - if throws, buffer unchanged
this.onYield?.({ output, items });

// Cache items before clearing buffer (for yield recovery)
this.lastYieldCache = [...this._buffer];

// Clear buffer
this._buffer.length = 0;

return output;
```

---

### SerialPromptBuffer

Yields one buffered prompt at a time in FIFO order.

#### `_validateOutputLimit()`

**Signature:** `protected _validateOutputLimit(data: PromptBufferItem[]): void`

**Validation:** Validate each individual prompt against `maxOutputLength`.

**Behavior:**

```typescript
// Validate each prompt individually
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

#### `_processYield()`

**Signature:** `protected _processYield(): T`

**Synchronous Requirement:** Must be synchronous (no await/yield). Prevents buffer corruption if onYield throws - buffer remains unchanged on error.

**Returns:** Formatted output ready to yield to consumer

**Behavior:**

```typescript
// Read first item from buffer (read-only)
const item = this._buffer[0];
const content = item.prompt;

// Transform content into output format
const output = this.formatOutput(content);

// Call onYield callback with transformed output - if throws, buffer unchanged
this.onYield?.({ output, items: [item] });

// Cache item before removing from buffer (for yield recovery)
this.lastYieldCache = [item];

// Shift first item from buffer
this._buffer.shift();

return output;
```

---

## Test Strategy

### Testing Philosophy

Tests focus on the high-risk areas: concurrent operations, async coordination, state transitions, and synchronous execution guarantees. Tests validate behavior, not implementation details. Async timing dependencies are tested explicitly with deliberate race conditions and staggered operations.

### Test Types & Purpose

**Unit Tests**

- **What:** Individual methods, state transitions, error conditions, class-specific behavior (BatchedPromptBuffer vs SerialPromptBuffer)
- **Why:** Fast feedback on core logic, validation, and error handling
- **Coverage Target:** All public methods, all state transitions, all error classes

**Integration Tests**

- **What:** AsyncIterator consumption by SDK-like consumer, concurrent addPrompt operations with real async contexts, abort signal integration
- **Why:** Verify async generator protocol, promise coordination, and SDK contract compliance
- **Coverage Target:** All AsyncIterator protocol methods (.next(), .return(), .throw()), all lifecycle transitions under load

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

- **Scenario:** onYield callback throws during `_processYield()` - verify buffer unchanged, error propagates to iterator consumer, state transitions to "terminated"
- **Scenario:** AbortSignal fires during synchronous yield processing (between await return and yield) - verify synchronous processing completes, then transitions to "aborted"
- **Scenario:** Multiple yields in sequence, onYield throws on third yield - verify first two yields succeeded with buffer mutations, third yield fails with buffer unchanged
- **Edge Case:** onYield callback throws but error is caught - verify buffer still unchanged (consistency preserved even if error handling changes)

**Promise Coordination**

- **Scenario:** onDataAvailable() called before any prompts added - verify promise pending until addPrompt() called, then resolves
- **Scenario:** onDataAvailable() called after prompts exist - verify promise resolves immediately
- **Scenario:** onDataAvailable() called after abort - verify promise rejects with PromptBufferAbortError
- **Scenario:** Multiple concurrent onDataAvailable() calls with single addPrompt() - verify all callers resolve simultaneously (same promise instance)
- **Scenario:** dataReadyPromise resolved, generator resets it, new onDataAvailable() call - verify new promise instance created by generator (not by clearBuffer or other methods)
- **Edge Case:** dataReadyPromise rejected in cleanup, onDataAvailable() called again - verify returns same rejected promise, rejectDataReady is null

**Yield Recovery (Success Criteria #4)**

- **Scenario (BatchedPromptBuffer):** Yield batch of 3 prompts, call restoreLastYield() - verify all 3 individual PromptBufferItems restored to front of buffer in original order, returns true
- **Scenario (SerialPromptBuffer):** Yield single prompt, call restoreLastYield() - verify single PromptBufferItem restored to front of buffer, returns true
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
- **Scenario (BatchedPromptBuffer):** Add batch where total concatenated length (with existing buffer + separators) exceeds maxOutputLength - verify PromptBufferOutputLimitError, buffer unchanged
- **Scenario (SerialPromptBuffer):** Add batch where one prompt exceeds maxOutputLength - verify PromptBufferOutputLimitError, buffer unchanged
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
  - Output limit exceeded (BatchedPromptBuffer) - verify PromptBufferOutputLimitError when total concatenated length exceeds maxOutputLength
  - Output limit exceeded (SerialPromptBuffer) - verify PromptBufferOutputLimitError when any individual prompt exceeds maxOutputLength
  - Validation failure leaves buffer unchanged - verify buffer state identical before/after failed addPrompts()
  - Called after abort - verify PromptBufferStateError thrown
  - dataReadyPromise resolved once - verify single resolution after successful batch add, not per prompt
- **Abort scenarios:**
  - [Symbol.asyncIterator]() with pre-aborted signal - verify immediate PromptBufferAbortError throw, state transitions to "aborted"
  - AbortSignal with custom reason - verify PromptBufferAbortError.reason matches signal.reason

**Class-Specific Behavior**

- **BatchedPromptBuffer:**
  - Empty buffer yield - verify empty string returned
  - Single prompt - verify no separator added
  - Multiple prompts - verify correct separator placement between prompts, FIFO order
  - `_calculateBatchedLength()` - verify correct calculation with empty buffer, single prompt, multiple prompts
  - Output limit validation - verify addPrompt rejects when concatenated total would exceed maxOutputLength
  - Separator length validation - verify separator exceeding maxOutputLength rejected in constructor
- **SerialPromptBuffer:**
  - Single prompt yield - verify only first prompt yielded, buffer length decreases by 1
  - Subsequent yields - verify FIFO order maintained across multiple .next() calls
  - maxOutputLength validation - verify single prompt exceeding limit throws PromptBufferOutputLimitError

**Memory Safety**

- **Scenario:** Complete lifecycle (active → aborted) - verify AbortSignal listener removed, generator nulled, no dangling references
- **Scenario:** Complete lifecycle (active → terminated) - verify cleanup completes, generator nulled, onCleanupComplete() resolves
- **Edge Case:** Rapid abort/cleanup cycles - verify no listener accumulation, no memory leaks, generator properly released

### Test Implementation Notes

**Test Organization:**

- File structure: `test/prompt-buffer/` with separate files for AbstractPromptBuffer, BatchedPromptBuffer, SerialPromptBuffer, and integration tests
- Naming: `<ClassName>.test.ts` for unit tests, `<ClassName>.integration.test.ts` for async/concurrency tests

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
