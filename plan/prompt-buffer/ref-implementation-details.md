# PromptBuffer Implementation Notes

Additional context and rationale for implementation patterns defined in design-prompt-buffer.md.

## Critical Requirements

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

## Constructor

Validates all config inputs and collects errors comprehensively before throwing. Initializes all properties including data ready promise and cleanup complete promise.

## Buffer Mutation Flow

1. Public method (addPrompt/addPrompts/restoreLastYield) validates inputs and checks lifecycle state
2. Delegates to `#addToBuffer(data, operation)` with "push" or "unshift"
3. `#addToBuffer()` captures `wasEmpty` state before mutation
4. Checks capacity against `maxBufferLength`
5. Validates output limits (mode-specific: batch uses `#validateBatchOutputLimit()`, serial uses `#validateSerialOutputLimit()`)
6. Mutates buffer via push/unshift
7. If buffer transitioned from empty → non-empty, calls `#resetDataReadyPromise()` to wake awaiting consumers

## Promise Signaling

**`#resetDataReadyPromise()`:** Resolves current promise with `true`, then creates new promise. Only called by `#addToBuffer()` on empty → non-empty transition (plus initial setup in constructor).

**`onDataAvailable()`:** Returns immediately if buffer non-empty. Otherwise wraps internal `dataReadyPromise` with `.then()` transform that rejects on Error results. Multiple concurrent calls share the same underlying promise, so all resolve simultaneously when data arrives.

## Iterator Lifecycle

**Generator loop:** `while (this.#lifecycleState === "active")` checks buffer, processes if non-empty, awaits `dataReadyPromise` if empty. Loop exits when state transitions to aborted/terminated.

**Abort flow:**
1. `#triggerDispose()` initiates async `dispose()` without blocking (fire-and-forget with error logging)
2. `dispose()` transitions state to "aborted" and resolves `dataReadyPromise` with PromptBufferAbortError
3. Generator loop exits on next iteration (state check or promise resolution)
4. Finally block calls `#triggerDispose()` to ensure cleanup runs in all paths
5. Native generator drains pending `next()` calls with `{done: true, value: undefined}`

**Error handling:** Errors from yield methods or onYield callback caught in generator catch block, transition to "terminated" state. Finally block ensures cleanup runs.

## Yield Processing

**Mode-specific processing:**
- Batch: Concatenates all buffer items with separator, clears entire buffer after yield
- Serial: Takes first item, removes it after yield

**Yield sequence (atomic):**
1. Compute content (concatenated string or single prompt)
2. Call `formatOutput(content)` to transform to type T
3. Call `onYield` callback if provided (synchronous)
4. Update yield recovery cache (`#lastYieldCache`, `#lastYieldRestored`)
5. Mutate buffer (clear or shift)
6. Return formatted output to generator which immediately yields

## Yield Recovery

**Cache management:** Each yield updates `#lastYieldCache` with original `PromptBufferItem[]` and resets `#lastYieldRestored` flag. Cache persists across yields (only most recent recoverable).

**Restoration:** `restoreLastYield()` delegates to `#addToBuffer(this.#lastYieldCache, "unshift")` to prepend items. Sets `#lastYieldRestored` flag. Subsequent calls return true while items remain in buffer (idempotent until re-yielded).

## Validation

**Batch mode output limit:** Calculates current buffer length with separators, plus new data length with separators, plus separator between current and new. Validates total against `maxOutputLength`.

**Serial mode output limit:** Validates each individual prompt in the batch against `maxOutputLength`.

**Capacity:** Validates `buffer.length + data.length <= maxBufferLength` before mutation.

## Cleanup

**Resource disposal order (in `dispose()`):**
1. Capture abort reason (first one wins)
2. Transition to "aborted" state (only if still active)
3. Resolve `dataReadyPromise` with PromptBufferAbortError
4. Await `generator.return()` to drain pending queue and run finally block
5. Remove abort event listener
6. Null signal reference
7. Resolve `cleanupCompletePromise` with terminationError or abortReason

**Buffer preservation:** Buffer contents preserved on abort/termination. Caller must explicitly call `clearBuffer()` to free memory if needed.

## SDK Integration

**formatOutput function:** Transforms string content into SDK-specific message structure. For Claude Code SDK, wraps content in `{type: "user", message: {role: "user", content}}` structure.

**Generic type parameter:** Consumer specifies output type via formatOutput return type. Component is agnostic to output structure.
