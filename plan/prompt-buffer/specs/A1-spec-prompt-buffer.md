# spec-prompt-buffer

**Epic:** A
**Task:** 1
**Testspec:** plan/prompt-buffer/testspec-prompt-buffer.md

**Context documents (read first):**

- plan/prompt-buffer/design-prompt-buffer.md (complete design with rationale)
- plan/prompt-buffer/requirements-prompt-buffer.md (objectives and success criteria)

---

## CRITICAL: Your Directive vs Context

**Your PRIMARY directive:** THIS spec tells you what to implement and how to approach it.

**Context (guardrails):** Testspec defines contract tests you must pass. Those tests are guardrails - make them pass, then add your implementation tests.

---

## Your Task

Implement the PromptBuffer component: a generic async buffer that safely manages concurrent user prompt inputs and delivers them to consumers via AsyncIterator interface. Create three classes (`AbstractPromptBuffer<T>`, `BatchedPromptBuffer<T>`, `SerialPromptBuffer<T>`) with async generator pattern, comprehensive error handling, and complete lifecycle management including abort handling and resource cleanup.

## What You're Building

- `src/prompt-buffer/AbstractPromptBuffer.ts` - Base class with shared logic and async generator
- `src/prompt-buffer/BatchedPromptBuffer.ts` - Concatenates prompts with separator
- `src/prompt-buffer/SerialPromptBuffer.ts` - Yields one prompt at a time
- `src/prompt-buffer/errors.ts` - All error classes
- `src/prompt-buffer/types.ts` - Type definitions
- `src/prompt-buffer/index.ts` - Public API exports

## Success Criteria

Your implementation is complete when:

1. **All contract tests pass** - Run testspec test suite
2. **Concurrent operations are safe** - 15 concurrent addPrompt() calls complete without data loss or corruption
3. **Synchronous yield processing** - onYield callback throws do not corrupt buffer state
4. **Yield recovery works** - restoreLastYield() correctly restores cached items to buffer front
5. **Batch operations are atomic** - addPrompts() validates all items before mutating buffer
6. **Lifecycle management is complete** - All resources cleaned up on abort/termination, no memory leaks
7. **Type safety is enforced** - Generic type T flows correctly through formatOutput and AsyncIterator

## Critical Requirements

### Resolve-Based Promise Pattern (HARD RULE)

Follow this pattern from design-prompt-buffer.md section "Prescriptive Code Patterns" exactly:

**dataReadyPromise NEVER rejects** - it resolves with `true` (data available) or `Error` (abort/termination).

```typescript
// Internal promise type (never rejects)
type DataReadyResult = true | Error;

// In _resetDataReadyPromise()
const { promise, resolve } = Promise.withResolvers<DataReadyResult>();
this.dataReadyPromise = promise;
this.resolveDataReady = resolve;

// In performCleanup() - resolve with Error, not reject
if (this.resolveDataReady) {
  const error =
    this.lifecycleState === "aborted"
      ? new PromptBufferAbortError(abortReason)
      : this.terminationError;
  this.resolveDataReady(error); // Resolve, don't reject
  this.resolveDataReady = null;
}

// In onDataAvailable() - transform Error result to rejection for external API
return this.dataReadyPromise.then((result) => {
  if (result instanceof Error) {
    return Promise.reject(result);
  }
  return;
});
```

Why: This prevents the generator's catch block from triggering on clean aborts, which would incorrectly transition to "terminated" state. The catch block is only for real execution errors (onYield throws, processing fails).

See design-prompt-buffer.md "Prescriptive Code Patterns" section for complete explanation.

### Single-Location Buffer Mutation (HARD RULE)

Follow this pattern from design-prompt-buffer.md section "Prescriptive Code Patterns" exactly:

**ONLY `_addToBuffer()` mutates the buffer and calls `_resetDataReadyPromise()`** (plus initial setup in constructor).

```typescript
protected _addToBuffer(data: PromptBufferItem[], operation: 'push' | 'unshift'): void {
  // Capture state BEFORE mutation
  const wasEmpty = this._buffer.length === 0;

  // Validate capacity
  const newTotal = this._buffer.length + data.length;
  if (newTotal > this.config.maxBufferLength) {
    throw new PromptBufferCapacityError(newTotal, this.config.maxBufferLength);
  }

  // Validate output limits (delegates to concrete class)
  this._validateOutputLimit(data);

  // Mutate buffer
  if (operation === 'push') {
    this._buffer.push(...data);
  } else {
    this._buffer.unshift(...data);
  }

  // CRITICAL: Only signal on empty → non-empty transition
  if (wasEmpty && this._buffer.length > 0) {
    this._resetDataReadyPromise();
  }
}
```

Why: This single-location pattern prevents race conditions and memory leaks from orphaned promises. All public mutators (`addPrompt`, `addPrompts`, `restoreLastYield`) delegate to `_addToBuffer()`.

See design-prompt-buffer.md "Prescriptive Code Patterns" section for complete explanation.

### Generator Loop Structure

Follow this pattern from design-prompt-buffer.md section "[Symbol.asyncIterator]()" exactly:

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

      const output = this._processYield(); // MUST BE SYNCHRONOUS

      yield output;
    }
  } catch (error) {
    // Transition to terminated state (only for real execution errors)
    this.lifecycleState = 'terminated';
    this.terminationError = error;
    throw error;
  } finally {
    this.performCleanup();
  }
}
```

Why: while condition checks both lifecycleState and signal, await dataReadyPromise then check if result is Error to break cleanly without throwing, catch block only triggers on real execution errors (onYield throws), finally block always runs cleanup.

See design-prompt-buffer.md "[Symbol.asyncIterator]()" section for complete implementation.

### Synchronous Yield Processing

`_processYield()` MUST be synchronous (no await/yield):

```typescript
protected _processYield(): T {
  // Read operations (before mutation)
  const content = this._buffer.map(item => item.prompt).join(this.config.separator);
  const items = [...this._buffer];

  // Transform
  const output = this.formatOutput(content);

  // Callback (if throws, buffer unchanged)
  this.onYield?.({ output, items });

  // Cache BEFORE mutation
  this.lastYieldCache = [...this._buffer];

  // Mutate buffer
  this._buffer.length = 0;  // or this._buffer.shift() for SerialPromptBuffer

  return output;
}
```

Why: Prevents buffer corruption if onYield callback throws - buffer must remain unchanged on error.

See design-prompt-buffer.md "\_processYield()" sections for class-specific implementations.

## What NOT to Do

- DO NOT make dataReadyPromise reject - it must resolve with Error object instead
- DO NOT mutate buffer outside of `_addToBuffer()` and `_processYield()` methods
- DO NOT make `_processYield()` async - it must complete synchronously
- DO NOT create multiple generators per instance - enforce with `_generatorStarted` flag
- DO NOT modify buffer in `_validateOutputLimit()` - it's validation only
- DO NOT add backwards compatibility for older APIs - this is new implementation

## Implementation Directives

**File Structure:**

```
src/prompt-buffer/
├── types.ts              # Type definitions (PromptBufferItem, Config types, Logger)
├── errors.ts             # All error classes
├── AbstractPromptBuffer.ts
├── BatchedPromptBuffer.ts
├── SerialPromptBuffer.ts
└── index.ts              # Public exports
```

**Constructor Validation:**

Follow exact validation logic from design-prompt-buffer.md "Constructor" section. Collect ALL errors before throwing PromptBufferValidationError.

**State Machine:**

Implement state transitions exactly as specified in design-prompt-buffer.md "Lifecycle States and State Transitions" section. All abort transitions go through performCleanup(), all termination transitions go through generator catch block.

**Resource Cleanup:**

Follow exact cleanup sequence from design-prompt-buffer.md "Resource Cleanup Matrix" and "performCleanup()" section. Defensive null checks, idempotent design.

**Yield Recovery:**

Cache original PromptBufferItem[] before buffer mutation in `_processYield()`. restoreLastYield() compares IDs to detect if items already in buffer.

## Testing Guidance

Contract tests are in testspec. Here, provide guidance for implementation-specific tests:

**Implementation Tests to Add:**

- Internal state consistency checks (promise lifecycle, cache management)
- Defensive null check coverage in performCleanup()
- Edge cases in \_calculateBatchedLength() (empty, single, multiple)
- Promise instance lifecycle (verify new promise created after resolution)
- Buffer mutation ordering (verify operations never interleave)

**Performance Validation:**

- 15 concurrent addPrompt() calls complete in <200ms
- AbortSignal.abort() triggers state transition within 10ms
- No event listeners remaining after cleanup

**Memory Safety:**

- Verify generator, abortSignal, listeners all nulled after cleanup
- Verify no promise orphaning on concurrent operations

## Integration Notes

**ClaudeSession Integration Contract:**

- ClaudeSession provides formatOutput function to create SDK message structure
- ClaudeSession consumes buffer via for-await-of pattern with AbortSignal
- ClaudeSession uses onYield callback for debug logging
- Buffer is consumer-agnostic - ClaudeSession is reference implementation

**AsyncIterator Protocol:**

- [Symbol.asyncIterator](signal?: AbortSignal) returns AsyncIterator<T>
- Consumer calls .next() after each conversational turn
- Consumer can call .return() to abort iteration
- Consumer can call .throw(error) to inject error

**AbortSignal Integration:**

- Signal registered on iterator start
- Listener calls generator.return() on abort
- Cleanup happens in finally block
- Pre-aborted signals handled immediately

## Files You'll Create

- `src/prompt-buffer/types.ts` - Type definitions (PromptBufferItem, Config types, Logger interface)
- `src/prompt-buffer/errors.ts` - Error classes (5 total: Validation, Capacity, OutputLimit, State, Abort)
- `src/prompt-buffer/AbstractPromptBuffer.ts` - Base class with async generator and shared logic
- `src/prompt-buffer/BatchedPromptBuffer.ts` - Batched concatenation implementation
- `src/prompt-buffer/SerialPromptBuffer.ts` - Serial FIFO implementation
- `src/prompt-buffer/index.ts` - Public API exports
- `test/prompt-buffer/AbstractPromptBuffer.test.ts` - Base class unit tests
- `test/prompt-buffer/BatchedPromptBuffer.test.ts` - Batched buffer unit tests
- `test/prompt-buffer/SerialPromptBuffer.test.ts` - Serial buffer unit tests
- `test/prompt-buffer/integration.test.ts` - AsyncIterator and concurrency tests
