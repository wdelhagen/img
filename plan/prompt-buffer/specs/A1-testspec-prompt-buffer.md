# testspec-prompt-buffer

**Core Spec:** plan/prompt-buffer/spec-prompt-buffer.md (READ FIRST for full context)

**Context documents (read first):**

- plan/prompt-buffer/design-prompt-buffer.md (especially "Test Strategy" section)

---

## CRITICAL: Your Directive vs Context

**Your PRIMARY directive:** THIS testspec tells you what tests to create and what API shells to build.

**Context (background only):** Core spec defines what the feature does. Read it to understand the feature, but THIS testspec is your task directive.

---

## Your Task

Create executable specification tests and API shells for PromptBuffer component BEFORE code-specialist implements internals.

Your output: Failing tests that validate the contract, not comprehensive coverage.

## Test Files to Create

- `test/prompt-buffer/contract/errors.test.ts` - Error class contracts
- `test/prompt-buffer/contract/AbstractPromptBuffer.contract.test.ts` - Base class API contract
- `test/prompt-buffer/contract/BatchedPromptBuffer.contract.test.ts` - Batched buffer contract
- `test/prompt-buffer/contract/SerialPromptBuffer.contract.test.ts` - Serial buffer contract
- `test/prompt-buffer/contract/lifecycle.contract.test.ts` - State transitions and cleanup
- `test/prompt-buffer/contract/concurrent.contract.test.ts` - Concurrent operations

## API Shells to Create

**CRITICAL: Two Categories of Code**

### 1. Supporting Code (FULLY IMPLEMENT in testspec)

**Error classes** - ALWAYS fully implemented:

```typescript
// src/prompt-buffer/errors.ts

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
```

**Types and interfaces** - Type definitions, no implementation:

```typescript
// src/prompt-buffer/types.ts

export type PromptBufferItem = {
  prompt: string;
  id: string;
};

export type PromptBufferContents = PromptBufferItem[];

export type PromptBufferState = "active" | "aborted" | "terminated";

export type DataReadyResult = true | Error;

export type onYieldArgs<T> = {
  output: T;
  items: PromptBufferItem[];
};

export interface Logger {
  debug(message: string, data?: any): void;
  warn(message: string, data?: any): void;
  error(message: string, data?: any): void;
}

export interface AbstractPromptBufferConfig<T> {
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
}

export interface BatchedPromptBufferConfig<T>
  extends AbstractPromptBufferConfig<T> {
  separator: string;
}

export type SerialPromptBufferConfig<T> = AbstractPromptBufferConfig<T>;
```

### 2. Functional Code (SHELLS ONLY - throw "Not implemented")

**Classes** - API shells with "Not implemented" throws:

```typescript
// src/prompt-buffer/AbstractPromptBuffer.ts

import type {
  AbstractPromptBufferConfig,
  PromptBufferContents,
  PromptBufferItem,
  PromptBufferState,
} from "./types";

export abstract class AbstractPromptBuffer<T> {
  constructor(config: AbstractPromptBufferConfig<T>) {
    throw new Error("Not implemented");
  }

  addPrompt(prompt: string, id: string | number): void {
    throw new Error("Not implemented");
  }

  addPrompts(prompts: Array<{ prompt: string; id: string | number }>): void {
    throw new Error("Not implemented");
  }

  getBufferContents(): PromptBufferContents {
    throw new Error("Not implemented");
  }

  getBufferLength(): number {
    throw new Error("Not implemented");
  }

  clearBuffer(): PromptBufferContents {
    throw new Error("Not implemented");
  }

  onDataAvailable(): Promise<void> {
    throw new Error("Not implemented");
  }

  getState(): PromptBufferState {
    throw new Error("Not implemented");
  }

  restoreLastYield(): boolean {
    throw new Error("Not implemented");
  }

  dispose(): void {
    throw new Error("Not implemented");
  }

  onCleanupComplete(): Promise<unknown> {
    throw new Error("Not implemented");
  }

  [Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T> {
    throw new Error("Not implemented");
  }

  protected abstract _validateOutputLimit(data: PromptBufferItem[]): void;
  protected abstract _processYield(): T;
}

// src/prompt-buffer/BatchedPromptBuffer.ts

import { AbstractPromptBuffer } from "./AbstractPromptBuffer";
import type { BatchedPromptBufferConfig } from "./types";

export class BatchedPromptBuffer<T> extends AbstractPromptBuffer<T> {
  constructor(config: BatchedPromptBufferConfig<T>) {
    super(config);
    throw new Error("Not implemented");
  }

  protected _validateOutputLimit(data: any): void {
    throw new Error("Not implemented");
  }

  protected _processYield(): T {
    throw new Error("Not implemented");
  }
}

// src/prompt-buffer/SerialPromptBuffer.ts

import { AbstractPromptBuffer } from "./AbstractPromptBuffer";
import type { SerialPromptBufferConfig } from "./types";

export class SerialPromptBuffer<T> extends AbstractPromptBuffer<T> {
  constructor(config: SerialPromptBufferConfig<T>) {
    super(config);
    throw new Error("Not implemented");
  }

  protected _validateOutputLimit(data: any): void {
    throw new Error("Not implemented");
  }

  protected _processYield(): T {
    throw new Error("Not implemented");
  }
}

// src/prompt-buffer/index.ts

export { AbstractPromptBuffer } from "./AbstractPromptBuffer";
export { BatchedPromptBuffer } from "./BatchedPromptBuffer";
export { SerialPromptBuffer } from "./SerialPromptBuffer";
export * from "./errors";
export * from "./types";
```

## Required Tests

### Critical Tests (from design - copy exact code)

Design document provides comprehensive test scenarios but no exact test code. All tests below are described - test-specialist will write the code.

### Error Class Tests

Create tests that verify error class structure and properties:

**PromptBufferValidationError:**

- Constructor accepts errors array
- Message includes all errors
- errors property contains original array
- name property is 'PromptBufferValidationError'

**PromptBufferCapacityError:**

- Constructor accepts currentLength and maxBufferLength
- Message includes both values
- Properties accessible: currentLength, maxBufferLength
- name property is 'PromptBufferCapacityError'

**PromptBufferOutputLimitError:**

- Constructor accepts attemptedLength and maxOutputLength
- Message includes both values
- Properties accessible: attemptedLength, maxOutputLength
- name property is 'PromptBufferOutputLimitError'

**PromptBufferStateError:**

- Constructor accepts state and message
- Message includes state and custom message
- state property accessible
- name property is 'PromptBufferStateError'

**PromptBufferAbortError:**

- Constructor accepts optional reason
- Message includes reason or "no reason provided"
- reason property accessible
- name property is 'PromptBufferAbortError'

### Constructor Validation Tests

Create validation tests that verify constructor throws PromptBufferValidationError for:

**AbstractPromptBufferConfig validation:**

- formatOutput not a function: "formatOutput must be function"
- maxOutputLength not a number: "maxOutputLength must be positive number"
- maxOutputLength zero or negative: "maxOutputLength must be positive number"
- maxBufferLength not a number: "maxBufferLength must be positive number"
- maxBufferLength zero or negative: "maxBufferLength must be positive number"
- logger missing methods: "logger must have debug, warn, and error methods"
- onYield not a function: "onYield must be function"
- Multiple errors collected: PromptBufferValidationError.errors contains all

**BatchedPromptBufferConfig validation:**

- separator not a string: "separator must be non-empty string"
- separator empty string: "separator must be non-empty string"
- separator exceeds maxOutputLength: "separator length exceeds maxOutputLength"

### Lifecycle and State Management Tests

Create state transition tests that verify:

**Initial state:**

- getState() returns 'active' after construction

**[Symbol.asyncIterator]() called once:**

- First call succeeds, returns AsyncIterator
- Second call throws PromptBufferStateError with message "Iterator already started"

**State transitions on abort:**

- AbortSignal fires while awaiting data → state becomes 'aborted'
- generator.return() called → state becomes 'aborted'
- dispose() called while active → state becomes 'aborted'

**State transitions on termination:**

- onYield throws → state becomes 'terminated'
- generator.throw() called → state becomes 'terminated'

**Operations blocked in non-active states:**

- addPrompt() after abort → throws PromptBufferStateError
- addPrompts() after abort → throws PromptBufferStateError
- onDataAvailable() after abort → throws PromptBufferStateError
- restoreLastYield() after abort → throws PromptBufferStateError
- [Symbol.asyncIterator]() after abort → throws PromptBufferStateError

**Cleanup verification:**

- onCleanupComplete() resolves after abort
- onCleanupComplete() resolves after termination
- dispose() is idempotent (can call multiple times)

### Concurrent Operations Tests

Create concurrency tests that verify:

**15 concurrent addPrompt() calls before iterator starts:**

- All 50 prompts buffered
- FIFO order preserved (check IDs match [0,1,2,...,49])
- No data loss
- No buffer corruption
- Completes in <200ms

**15 concurrent addPrompt() calls with staggered timing while iterator active:**

- All prompts delivered
- FIFO order preserved
- No data loss

**AbortSignal fires during concurrent addPrompt() calls:**

- In-flight calls complete or throw PromptBufferStateError
- Buffer preserves successfully-added prompts
- Subsequent calls throw PromptBufferStateError

**maxBufferLength exceeded during concurrent adds:**

- PromptBufferCapacityError thrown
- Buffer state consistent (not corrupted)

**clearBuffer() called during concurrent addPrompt() operations:**

- No dataReadyPromise orphaning
- All completed adds accounted for

### Yield Processing Tests

Create yield tests that verify:

**onYield callback throws:**

- Buffer unchanged (check contents before/after)
- Error propagates to iterator consumer
- State transitions to 'terminated'

**Multiple yields in sequence, onYield throws on third:**

- First two yields succeeded with buffer mutations
- Third yield fails with buffer unchanged

**AbortSignal fires during synchronous yield processing:**

- Synchronous processing completes
- Then transitions to 'aborted'

### Promise Coordination Tests

Create promise tests that verify:

**onDataAvailable() before prompts added:**

- Promise pending
- Resolves when addPrompt() called

**onDataAvailable() after prompts exist:**

- Promise resolves immediately

**onDataAvailable() after abort:**

- Promise rejects with PromptBufferAbortError

**Multiple concurrent onDataAvailable() calls:**

- All callers resolve simultaneously (same promise instance)

### Yield Recovery Tests

Create restoreLastYield() tests that verify:

**BatchedPromptBuffer - restore batch:**

- Yield batch of 3 prompts
- Call restoreLastYield() → returns true
- All 3 PromptBufferItems restored to front in original order
- Next yield delivers restored items first

**SerialPromptBuffer - restore single:**

- Yield single prompt
- Call restoreLastYield() → returns true
- Single PromptBufferItem restored to front

**Idempotent restoration:**

- Call restoreLastYield() twice without yielding between
- First call returns true (restores)
- Second call returns true (already in buffer, no duplication)

**Cache persists across yields:**

- Yield batch A, yield batch B
- Call restoreLastYield() → only batch B restored

**Before any yields:**

- Call restoreLastYield() → returns false

**After abort:**

- Call restoreLastYield() → throws PromptBufferStateError

### Batch Add Operations Tests

Create addPrompts() tests that verify:

**Atomic validation:**

- Add batch with validation failure at index 3
- Buffer unchanged
- No prompts from batch added

**Capacity validation:**

- Add batch exceeding maxBufferLength
- PromptBufferCapacityError thrown
- Buffer unchanged

**Output limit validation (BatchedPromptBuffer):**

- Add batch where total concatenated length exceeds maxOutputLength
- PromptBufferOutputLimitError thrown
- Buffer unchanged

**Output limit validation (SerialPromptBuffer):**

- Add batch where one prompt exceeds maxOutputLength
- PromptBufferOutputLimitError thrown
- Buffer unchanged

**Empty array:**

- PromptBufferValidationError thrown

**Successful batch add:**

- All 10 prompts in buffer
- FIFO order preserved
- dataReadyPromise resolved once (not 10 times)

### Class-Specific Behavior Tests

Create class-specific tests that verify:

**BatchedPromptBuffer:**

- Single prompt: no separator added
- Multiple prompts: separator between each
- FIFO order maintained
- \_calculateBatchedLength() correct for empty/single/multiple

**SerialPromptBuffer:**

- Only first prompt yielded
- Buffer length decreases by 1 per yield
- FIFO order across multiple yields
- Single prompt exceeding maxOutputLength throws

## Expected Test Results

- All tests fail with 'Not implemented' errors
- No syntax or import errors
- Test suite runs in <5 seconds
- All tests isolated - can run in any order

## What NOT to Test

- Internal mechanics (\_addToBuffer, \_resetDataReadyPromise, performCleanup) - code-specialist tests these
- Performance benchmarks beyond basic gates
- SDK integration - that's ClaudeSession's tests

## Notes for test-specialist

Define CONTRACT through failing tests. Focus on public API behavior:

- Error class structure and properties
- Constructor validation
- State transitions
- Concurrent operation safety
- AsyncIterator protocol compliance
- Yield recovery behavior
- Batch operation atomicity

Do NOT implement class internals - only error classes and type definitions.
