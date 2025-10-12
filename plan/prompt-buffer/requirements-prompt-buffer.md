# WORKING

## Open Items

- none

## Deferred to Design

- none

## Research and References

- SDK Patterns `plan/claude-session/research/ref-sdk-patterns.md` - Confirms minimal SDKUserMessage structure and AsyncIterable contract
- ClaudeSession Design `plan/claude-session/design-claude-session.md`
- ClaudeSession Requirements `plan/claude-session/requirements-claude-session.md`

---

# SPEC

## Objective

Create a generic PromptBuffer class that manages incoming user prompts and provides them to consumers via AsyncIterator interface. The class is designed to be consumer-agnostic through a configurable formatOutput function, allowing it to work with any consumer type. A reference design demonstrates integration with the Claude Code TypeScript SDK's `query()` method streaming input mode as part of the ClaudeSession component. The class supports two operational modes: batch mode ensures conversational coherence by presenting all concurrent user inputs together, while serial mode provides deterministic behavior for testing scenarios by yielding one prompt at a time. The component exposes a generic AsyncIterator interface and provides an interface for queueing incoming prompts. The component also supports restoring only the most recent yielded prompt(s) back to the buffer, enabling recovery if the consumer was interrupted before processing.

1. **Batch mode**: Returns entire buffer contents concatenated in FIFO order joined with `separator` each time consumer calls `next()`
2. **Serial mode**: Returns single item in FIFO order each time consumer calls `next()`, for deterministic testing and experimentation

## Out of Scope

- Migration paths from previous versions
- Rollback or backward compatibility
- Dynamic configuration changes after construction (separator, limits, batch/serial mode)

## Assumptions

- **[✓] SDK AsyncIterable Contract**: SDK consumes AsyncIterator via for-await-of pattern and calls next() after each full conversational turn

  - Validation: Confirmed via spike tests in plan/claude-session/research/ref-sdk-patterns.md
  - Confidence: High
  - Risk if wrong: Complete failure (prompt delivery is core function)

- **[✓] Minimal SDKUserMessage Structure**: SDK accepts minimal message structure with only type and message fields, ignoring session_id/uuid/parent_tool_use_id

  - Validation: Confirmed via spike tests showing SDK generates its own session_id and handles missing fields gracefully
  - Confidence: High
  - Risk if wrong: Complete failure (prompt delivery is core function)

## Mandatory Constraints [Hard limits or restrictions on the solution space] (optional)

- **Iterator implementation approach**: MUST use manual AsyncIterator implementation (not async generators). Async generators hide termination behavior (queued .return(), code execution after suspension points) that prevents direct control needed for FIFO queue processing and immediate cleanup. Manual implementation provides direct control over error propagation (throw() method) and explicit management of pending promise resolution during abort and termination scenarios.

## Functional Requirements

### Public Interface

**Type Definitions:**

To establish a clear architectural contract, the following names and structures are mandatory constraints for the public interface.

| Element                    | Name                             | Required Structure                                           | Purpose                                                                                                                                                                                  |
| :------------------------- | :------------------------------- | :----------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Array Item Type**        | **`PromptBufferItem`**           | `{ prompt: string, id?: string }`                            | Defines the atomic unit of data stored in the buffer. The `id` is optional and used only for caller tracking/correlation purposes.                                                       |
| **Array Type Alias**       | **`PromptBufferContents`**       | `PromptBufferItem[]`                                         | Defines the type for returning the full buffer contents via public accessors (e.g., `getBufferContents()`, `clearBuffer()`).                                                             |
| **State Type Alias**       | **`PromptBufferState`**          | `"active" \| "aborted" \| "terminated"`                      | Defines the lifecycle state returned by `getState()` method.                                                                                                                             |
| **Generic Type Parameter** | **`T`**                          | Generic type parameter for formatOutput function return type | Defines the type of values yielded by the iterator. Consumer specifies this type (e.g., `PromptBuffer<SDKUserMessage>` for Claude SDK integration).                                      |
| **onYield arguments**      | **`onYieldArgs<T>`**             | `{output: T, items: PromptBufferItem[]}`                     | The formatted output that will be yielded to the consumer and the array of PromptBufferItem(s) that make up the content (single item array in serial mode, multiple items in batch mode) |

**Required Configuration (Caller-Provided):**

- formatOutput: **required** function `(content: string) => T` that formats concatenated prompt content into the format expected by the consumer. For SDK integration, formats string into SDKUserMessage structure. For other consumers, can return any format.
- maxOutputLength: limit on content string length before formatting
- maxBufferLength: limit on number of buffered items
- separator: string for concatenating prompts (batch mode only; serial mode ignores this property if provided)
- logger (optional): provides debug/warn/error methods
- onYield callback (optional): **synchronous** function `(onYieldArgs<T>) => void`, invoked after formatting but before yielding to consumer

**Public Methods:**

- **addPrompt(item: PromptBufferItem)**: Add a prompt to the buffer. If providing an ID, caller responsible for coercion to string.
- **addPrompts(items: PromptBufferItem[])**: Add multiple prompts to the buffer atomically. All prompts are validated before any are added. Empty array throws validation error.
- **getBufferContents()**: Returns read-only copy of buffer contents as `PromptBufferContents` (same structure as internal buffer)
- **getBufferLength()**: Returns current number of items in buffer
- **clearBuffer()**: Clears buffer and returns cleared items as `PromptBufferContents` (same structure as internal buffer)
- **onDataAvailable()**: Returns `Promise<void>` that resolves when buffered prompt data is available (see: Buffer State Signaling)
- **getState()**: Returns `PromptBufferState`
- **restoreLastYield()**: Returns boolean indicating whether the last yielded prompt(s) are available in the buffer. Returns true if prompts are in the buffer (restored on this call or already present from previous restore), false if no prompts are available to restore (nothing previously yielded or prompts already re-yielded to consumer). Enables recovery of prompts that were yielded to consumer but may not have been processed due to interruption.
- **onCleanupComplete()**: Returns `Promise<unknown>` that resolves with signal.reason when iterator cleanup finishes AND when any other additional resource cleanup finishes
- **dispose()**: Initiates cleanup when instance is no longer needed. Safe to call multiple times (idempotent). Transitions to aborted state if active, cleans up all resources.
- **[Symbol.asyncIterator](signal?: AbortSignal)**: Returns `AsyncIterator<T>` that yields formatted output to consumer. Can only be invoked once - subsequent calls must throw `PromptBufferStateError`

### Input Management

- Must accept PromptBufferItem objects at any time, regardless of iterator state
- Must accept and deliver all prompts that arrive without loss, regardless of timing

**Input Validation:**

- Prompt validation: Must reject non-string prompts, empty/whitespace-only content
- ID validation: If provided, ID must be non-empty string. Caller responsible for coercing numeric IDs to strings before creating PromptBufferItem.
- Limit validation:
  - maxBufferLength: Limits number of individual prompts in internal buffer at one time
  - Must reject new prompts and throw `PromptBufferCapacityError` when adding would exceed maxBufferLength, error includes metadata for current vs maximum values
- Error messages: Must throw `PromptBufferValidationError` with descriptive message including which field failed validation and the received value (when helpful)
- Validate all inputs at public method boundaries (constructor, addPrompt, addPrompts)

**Batch Input Validation (addPrompts):**

- Must validate all prompts in the array before adding any prompts to the buffer (atomic operation: all-or-nothing addition AND no interleaving with other addPrompt/addPrompts calls)
- Must reject empty array and throw `PromptBufferValidationError`
- Must validate each prompt and ID in the array using same rules as addPrompt
- Must validate total capacity: throw `PromptBufferCapacityError` if current buffer length plus array length exceeds maxBufferLength
- Must validate output limits for the entire batch (class-specific behavior below)
- On validation failure, must not modify buffer state (all-or-nothing semantics)
- Must resolve dataReadyPromise once after all prompts successfully added (not once per prompt)

**Out of Scope:**

- Prompt content formatting or sanitization beyond whitespace trimming - caller responsibility

### Error Classes

All error classes must define structured metadata properties to support error handling in callers.

- **`PromptBufferValidationError`**: Thrown for invalid configuration or prompt inputs. Must expose `errors: string[]` property containing all validation error messages to aid debugging.
- **`PromptBufferCapacityError`**: Thrown when adding a prompt would exceed `maxBufferLength`. Must expose `currentLength: number` and `maxBufferLength: number` metadata.
- **`PromptBufferOutputLimitError`**: Thrown when a prompt (serial) or concatenated batch would exceed `maxOutputLength`. Must expose `attemptedLength: number` and `maxOutputLength: number` metadata.
- **`PromptBufferStateError`**: Thrown when public mutators or iterator access occur after abort/termination or when multiple iterators are requested. Must expose current lifecycle `state: PromptBufferState`.
- **`PromptBufferAbortError`**: Thrown to signal user-initiated aborts to any awaiting consumers (e.g., pending iterator or `onDataAvailable()` callers), enabling callers to distinguish between normal completion and cancellation. Must expose optional `reason?: unknown` property from signal.reason.

### Buffer Processing

**FIFO Guarantees:**

The component must maintain strict FIFO ordering on both producer and consumer sides:

- **Producer-side FIFO**: Prompts must be stored in arrival order. When multiple prompts are added (via addPrompt or addPrompts), they must be buffered in the exact order they were received. This order must be preserved regardless of timing, concurrency, or operational mode.
- **Consumer-side FIFO**: Prompts must be yielded in the order they were added. In batch mode, all buffered prompts are concatenated in arrival order. In serial mode, prompts are yielded one at a time in arrival order. Additionally, when multiple next() calls are pending (buffer empty, multiple consumers waiting), those calls must be resolved in the order they were made as data becomes available.

**Buffer State Management:**

- Must expose contents of buffer (buffered prompts with their IDs) via read-only methods that return copies
- Must expose current buffer length (number of items)
- Must support clearing buffer and retrieving cleared items
- Must retain state of buffered prompts when aborted

**Yield Recovery:**

- Must preserve information about the last yielded prompt(s) to enable restoration if needed (e.g., SDK interrupted before processing)
- Must support restoring the last yielded prompt(s) back to the buffer in their original unconstructed form
- For batch mode: Must restore all individual prompt items that were concatenated in the last yield
- For serial mode: Must restore the single prompt item that was yielded
- Restored prompts must be added to the front of the buffer (prepended) to maintain correct ordering
- Restoration must be idempotent and support multiple interrupt/recovery cycles: repeated calls return true if items are already in buffer (no duplicate), return true if items restored (prepended), return false only if cache is null (never yielded)
- Each new yield must replace any previously saved yield information (only the most recent yield can be restored)
- Cache persists across yields to support multiple interrupt/recovery cycles

**Buffer State Signaling:** `onDataAvailable()`

- Promise resolves when addPrompt() is called (signaling data is available)
- Method returns resolved Promise if called while buffer is non-empty
- Multiple concurrent calls to onDataAvailable() must return the same promise instance (until buffer empties and promise resets)
- Intended use case: caller can await this promise to detect data arrival and interrupt SDK to initiate new conversational turn

**Mode-Specific Buffer Behavior:**

Batch mode:

- Must concatenate entire buffer contents as single string, joined with separator
- Must format the concatenated string using the provided formatOutput function
- Must invoke onYield callback (if provided) with: formatted output AND array of all PromptBufferItems that were concatenated
- Must yield formatted output to consumer via AsyncIterator
- Must enforce maximum concatenated message size on add and throw `PromptBufferOutputLimitError` when added prompt would cause concatenated prompts plus separator(s) to exceed maxOutputLength, including attempted vs allowed length
- Must support configurable separator string between concatenated prompts
- Must validate separator string: must be string, must not be empty (but may be whitespace only), must not exceed maxOutputLength
- **Batch validation (addPrompts)**: Must validate that adding all prompts in the array would not cause total concatenated length (including separators) to exceed maxOutputLength

Serial mode:

- Must retrieve next single item from buffer in FIFO order
- Must format the prompt string using the provided formatOutput function
- Must invoke onYield callback (if provided) with: formatted output AND single-item array containing the PromptBufferItem
- Must yield formatted output to consumer via AsyncIterator
- Must validate individual prompts on add and throw `PromptBufferOutputLimitError` when prompt exceeds maxOutputLength, including attempted vs allowed length
- **Batch validation (addPrompts)**: Must validate that each individual prompt in the array does not exceed maxOutputLength

**Out of Scope:**

- Source tracking or multi-tenancy - ClaudeSession responsibility
- Persistence of buffer state across restarts - in-memory only
- Prompt-response correlation - ClaudeSession responsibility
- Separator configuration management - caller provides separator
- Rate limiting or throttling
- SDK session or turn lifecycle management - caller responsibility

### Iterator Processing

**AsyncIterable Implementation:**

- PromptBuffer must implement AsyncIterable via [Symbol.asyncIterator] method
- [Symbol.asyncIterator] can only be invoked once per buffer instance - subsequent invocations must throw `PromptBufferStateError` with appropriate state metadata. This includes pre-aborted signals: if invoked with a pre-aborted signal, that counts as the one invocation and no retry is allowed.
- Must implement AsyncIterator interface that yields values of type `T` (the formatOutput function's return type)
- Component is consumer-agnostic and does not know or validate the structure of formatted output

**AsyncIterator Protocol Compliance:**

- `return(value?)` must store the value and return it consistently in all subsequent `next()` calls as `{done: true, value: <stored value>}`
- `throw(error)` behavior depends on iterator state:
  - **Active state**: Catches the error, returns `{done: true, value: undefined}`, stores error internally for observability, transitions to terminated
  - **Closed state (aborted/terminated)**: Rejects with the error (Promise.reject) - iterator already closed, nowhere for error to go
- When AbortSignal fires, `signal.reason` becomes the stored return value for all pending/subsequent `next()` calls
- All pending `next()` calls during termination resolve with `{done: true, value: <stored return value>}` where stored return value is:
  - The value passed to `return(value?)` if terminated via return
  - `signal.reason` if terminated via AbortSignal
  - `undefined` if terminated via `throw(error)` or processing error

**Blocking and Yielding Semantics:**

- Must yield immediately if prompts are buffered when `next()` is called
- Must block and wait for prompt arrival if buffer is empty when `next()` is called
- **Multiple concurrent next() calls**: Must process multiple concurrent next() calls in strict FIFO order as data becomes available
- **Atomicity Requirement**: The entire yield sequence (compute content → execute onYield → mutate buffer → complete yield) must be treated as an uninterruptible transaction. If any step fails, buffer state must remain unchanged. Atomicity takes precedence: if AbortSignal fires during an in-flight yield, the yield transaction must complete before abort processing begins.

**onYield Callback:**

- Must support optional onYield callback provided at construction time
- Must invoke onYield callback after formatting but before yielding to consumer
- MUST be synchronous. Callback signature: `(onYieldArgs<T>) => void`
- Formatted output passed to callback must exactly match output yielded to consumer
- PromptBufferItem(s) provide context about which original prompts contributed to the output

### Lifecycle Management

**Error Handling and Termination:**

- SDK errors: Must automatically abort iterator, preserve buffer state, store error in terminationError, enter terminated state, resolve pending next() with {done: true}
- onYield errors: Must automatically abort iterator, preserve buffer state, store error in terminationError, enter terminated state, resolve pending next() with {done: true}
- Stored errors available via getState() and internal terminationError property for debugging
- Lifecycle states: "active" = iterator started, "aborted" = clean shutdown from AbortSignal firing, "terminated" = error-forced shutdown from SDK/onYield errors
- PromptBufferStateError must expose current state to distinguish intentional cancellation from unexpected failure
- State enforcement: Must reject addPrompt(), onDataAvailable(), and restoreLastYield() calls once state is not `active` (i.e., `aborted` or `terminated`) by throwing `PromptBufferStateError` with current state metadata. clearBuffer() is allowed after abort/termination to enable memory cleanup.
- Never swallow errors - always store for observability
- Buffer state preserved on error - caller can use clearBuffer() to free memory if needed
- Custom error classes must provide actionable information via structured metadata (which field or limit failed, current vs maximum values)

**Abort and Cleanup:**

- [Symbol.asyncIterator] accepts optional AbortSignal parameter
- When AbortSignal fires, state must immediately transition to "aborted"
- When AbortSignal fires, component must initiate iterator cleanup
- Signal can be aborted before [Symbol.asyncIterator]() is called, which must block iteration initiation and initiate cleanUp process
- Must handle signal firing multiple times safely (idempotent behavior)
- Must retain state of buffered prompts when aborted (buffer array not cleared)
- Must expose onCleanupComplete() method that returns `Promise<unknown>` - informational only, resolves with signal.reason when iterator cleanup finishes AND when any other additional resource cleanup finishes (callers don't need to wait for it)
- Callers use clearBuffer() after abort/error if they want to free buffer memory
- **Must NOT process buffer, execute onYield callback, or yield via next() after abort or termination** - all iterator operations must be blocked once state transitions to aborted or terminated
- **Upon abort or termination, must immediately settle all pending promises:**
  - Pending `next()` calls: Must resolve with `{done: true, value: <returnValue>}` where returnValue is signal.reason (abort) or undefined (termination)
  - Pending `onDataAvailable()` calls on abort: Must reject with `PromptBufferAbortError` (signal.reason)
  - Pending `onDataAvailable()` calls on termination: Must reject with the termination error
  - **Critical**: Failure to settle all pending promises will cause external callers to hang forever waiting for data that will never arrive

**Logging and Observability:**

- Log a WARN when a prompt is rejected due to PromptBufferCapacityError.
- Log a DEBUG when the onDataAvailable() promise resolves.
- Log an ERROR when the onYield callback throws an error, including the stack trace.

**Memory Management:**

- Iterator resources: automatically cleaned up on error or abort
- Buffer array: preserved on error/abort unless caller explicitly calls clearBuffer()
- Caller responsibility: call clearBuffer() after error/abort if buffer memory should be freed

### Claude Code Reference Design

The PromptBuffer class must include a reference design that demonstrates integration with the Claude Code TypeScript SDK. This reference design serves as both a validation of the generic architecture and as a working example for the primary use case.

**SDK Integration Requirements:**

- Must provide a formatOutput function that converts string content to SDKUserMessage structure
- SDKUserMessage structure: `{ type: 'user', message: string }`
- Must integrate with SDK's `query()` method streaming input mode via AsyncIterable interface
- Must work within ClaudeSession component as the prompt delivery mechanism
- Must validate that SDK consumes prompts correctly via for-await-of pattern
- Must handle SDK-specific constraints (message size limits, session lifecycle)

**Reference Implementation Scope:**

- formatOutput function for SDK integration
- Example usage patterns showing both batch and serial modes with SDK
- Integration tests validating SDK consumption
- Documentation demonstrating ClaudeSession integration pattern

**Out of Scope:**

- SDK session management (ClaudeSession responsibility)
- SDK authentication or configuration
- SDK error handling beyond PromptBuffer interface

## Non-Functional Requirements

- **Correctness Over Performance**: This component prioritizes correctness and usability over performance optimization. This is neither a high-throughput nor low-latency application. However, it operates with unpredictable producer and consumer timing patterns where ANY data loss is catastrophic. Prefer clear, maintainable implementations over performance optimizations.
- **Concurrency Safety**: Must handle concurrent operations without data loss or corruption across all async contexts. Multiple concurrent next() calls without yields must queue and be resolved in FIFO order.
- **Memory Safety**: Must prevent memory leaks throughout entire lifecycle including normal operation, abort, and error scenarios
- **TypeScript Standards**: Must follow modern TypeScript patterns for async iterators, promises, and resource cleanup

## Architectural Constraints

- **Single Class**: Must implement a single PromptBuffer class that supports both batch and serial operational modes via configuration. If design determines that a template class structure is needed to achieve this cleanly, that is acceptable.
- **Generic Design**: Component must be generic over the output type `T`, specified by the consumer via the formatOutput function
- **formatOutput Function**: Required configuration that defines the output format. Component calls formatOutput but does not validate or inspect the result.

## Success Criteria

- **Concurrent addPrompt safety**: Test with 15 concurrent addPrompt calls from different async contexts with staggered timing - verify all 50 prompts buffered with no loss or corruption, maintaining arrival order (FIFO)
- **Abort and state preservation under concurrent load**: Test AbortSignal firing during 15 concurrent addPrompt calls with staggered timing - verify all added prompts correctly accounted for in either buffer state or delivered to SDK, rejects all subsequent addPrompt calls.
- **Yield sequence atomicity**: Test that the entire yield sequence (compute output → onYield → mutate buffer → SDK yield) is uninterruptible
  - verify buffer state remains unchanged if any step fails (processing fails, onYield throws), ensuring no data loss or corruption.
  - verify that atomicity takes precedence when AbortSignal fires during in-flight yield sequence and component subsequently completes in-flight atomic yield sequence, immediately transitions to "aborted" state and performs cleanup
- **Yield recovery correctness**: Test restoreLastYield() functionality
  - For batch mode: verify all individual prompts that were concatenated are restored in original form and order
  - For serial mode: verify single prompt is restored correctly
  - verify restored prompts appear at front of buffer and are re-yielded on next iteration
  - verify repeated calls: multiple calls to restoreLastYield() return true while prompts remain in buffer, then return false after prompts are re-yielded
  - verify new yield replaces previous restoration point (only most recent yield recoverable)
- **Batch add correctness**: Test addPrompts() functionality
  - verify all prompts validated before any added (atomic all-or-nothing semantics)
  - verify empty array throws PromptBufferValidationError
  - verify capacity validation against maxBufferLength for entire batch before adding
  - For batch mode: verify output limit validation considers total concatenated length of batch plus existing buffer
  - For serial mode: verify output limit validation checks each individual prompt in batch
  - verify validation failure leaves buffer unchanged
  - verify dataReadyPromise resolved once after successful batch add (not per prompt)
  - verify all prompts from batch appear in buffer in correct order

## Risks and Challenges

- **Async coordination between async input and async output**
- **Concurrency and race condition prevention for buffer mutation**
- **Atomicity for yield sequence**
- **Memory safety across lifecycle**
- **Terminated state consistency**
- **Pending promise cleanup on abort/termination**
- **Maintainability of complex async code**
- **Providing two concrete classes while maintaining DRY code**
- **Testing async code with timing dependencies**

## Dependencies

- **Node.js**: Standard async/await, Promise, and AsyncIterator behavior
- **TypeScript**: Generic types, async iterators, and type inference
- **Claude Code TypeScript SDK** (primary use case): The component integrates with the SDK's `query()` method via AsyncIterable interface. ClaudeSession provides the formatOutput function that converts strings to SDKUserMessage format. SDK experiments validate the AsyncIterable contract (see plan/claude-session/research/ref-sdk-patterns.md).
- **ClaudeSession component** (primary consumer): See plan/claude-session/requirements-claude-session.md and plan/claude-session/design-claude-session.md
