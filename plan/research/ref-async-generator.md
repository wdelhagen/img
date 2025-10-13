# Async Generator Behavior Reference

**Last Updated:** 2025-10-12

## Generator Suspension States

Async generators exist in one of four states:

1. **Not Started** - Object created via `gen()`, body has not executed
2. **Suspended at `yield`** - Generator yielded a value, waiting for consumer to call `.next()`
3. **Suspended at `await`** - Generator waiting for a promise to resolve
4. **Completed** - Generator has returned or thrown

## Termination Method Behavior

### `.return(value?)` Behavior by State

**Not Started:**
- Returns Promise that resolves immediately with `{done: true, value: value}`
- Generator body never executes
- Finally block never executes
- Generator permanently marked as completed

**Suspended at `yield`:**
- Returns Promise that resolves immediately with `{done: true, value: value}`
- Finally block executes immediately
- Generator completes

**Suspended at `await`:**
- Returns Promise that remains **pending** (does not resolve)
- Promise does NOT resolve until the awaited promise resolves
- Generator remains suspended until awaited promise settles
- Once awaited promise resolves: generator executes **all code line-by-line** until the next suspension point (yield/return/end)
- At suspension point: `.return()` takes effect, finally block executes, returned Promise resolves with `{done: true, value: value}`

**Completed (Aborted or Terminated):**
- Returns Promise that resolves immediately with `{done: true, value: value}`
- Return value is always the value passed to return(), regardless of how generator was previously terminated
- No side effects

**Key Finding:** return(value) always returns the provided value in its resolution, regardless of generator state. This applies even when calling return() on an already-completed generator.

### `.throw(error)` Behavior by State

**Not Started:**
- Promise rejects with error (NOT caught by generator)
- Generator body never executes
- Finally block never executes
- Error propagates as rejection

**Suspended at `yield`:**
- Promise rejects with error
- Catch block executes immediately (if present)
- Finally block executes immediately
- Generator completes

**Suspended at `await`:**
- Returns Promise that remains **pending** (does not resolve)
- Identical timing behavior to `.return()` in this state
- Promise does NOT resolve until the awaited promise resolves
- Once awaited promise resolves: generator executes **all code line-by-line** until the next suspension point
- At suspension point: `.throw()` takes effect, catch block executes (if present), finally block executes, returned Promise rejects

**Completed (Aborted or Terminated):**
- Promise rejects with error
- No side effects

**Key Finding:** throw(error) always rejects with the provided error in all states.

## Critical Discovery: Code Execution After `await`

When `.return()` or `.throw()` is called on a generator suspended at `await`:

1. The termination method returns a pending Promise (does not resolve)
2. The termination is **queued** but does not take effect immediately
3. When the awaited promise resolves, the generator **wakes up and continues executing**
4. **All code between the `await` and the next suspension point executes fully**
5. Only when the generator reaches a suspension point (yield/return/end) does the queued termination take effect

**Evidence:** Test v4 showed 5 lines of code executing simultaneously (same timestamp) after the awaited promise resolved, before the finally block executed.

**Implication:** Neither `.return()` nor `.throw()` provides immediate termination for awaiting generators. The generator **will** execute code after the await statement completes.

## Cleanup Patterns for Awaiting Generators

### Working Sequence

To terminate an awaiting generator and ensure cleanup runs:

1. Call `generator.return()` - queues termination, returns pending Promise
2. Resolve the awaited promise (typically with an error value)
3. Generator wakes and executes code until next suspension point
4. `.return()` takes effect at suspension point
5. Finally block executes
6. `.return()` Promise resolves

### Critical Loop Structure Requirement

The generator loop **must check termination conditions immediately after `await`** before performing any operations:

```typescript
while (this.lifecycleState === 'active' && !signal?.aborted) {
  const result = await this.dataReadyPromise;

  // CHECK IMMEDIATELY - before any other code
  if (result instanceof Error || signal?.aborted || this.lifecycleState !== 'active') {
    break;
  }

  // Safe to proceed with processing...
}
```

**Rationale:** Since code after `await` executes even when `.return()` has been called, the loop must check conditions immediately to prevent unwanted operations or additional loop iterations.

## Unified Cleanup Requirements

Cleanup must handle all four generator states:

| State | `.return()` Effect | Cleanup Path |
|-------|-------------------|--------------|
| Not Started | Resolves immediately | Direct cleanup only (finally never runs) |
| Suspended at `yield` | Resolves immediately, finally runs | Both direct and finally cleanup (idempotent) |
| Suspended at `await` | Pending until promise resolves | Both direct and finally cleanup (idempotent) |
| Completed | Resolves immediately | Direct cleanup only (finally already ran) |

**Pattern:** Unified cleanup method must be callable directly AND from the finally block. Must be idempotent (safe to call multiple times, checks nullable properties before use).

## Promise Resolution Strategy

For generators awaiting `dataReadyPromise`:

**Hard Rule:** The promise must resolve (not reject) with an error value:

```typescript
resolveDataReady(new Error('Aborted'));
```

**Rationale:** Rejecting the promise triggers the generator's catch block, causing incorrect state transitions (abort → terminated). Resolving with an Error value allows the generator to check the result and break cleanly without throwing.

## Pending next() Call Behavior

When multiple next() calls are queued (waiting for generator to yield):

**FIFO Ordering Guarantee:**
- Native generators maintain strict First-In-First-Out ordering
- Test with 100 concurrent next() calls: zero ordering violations
- Maximum queue depth tested: 99 calls waiting simultaneously
- Each call receives values in exact order they were invoked

**Termination with Pending Calls:**
- When return()/throw() called with N pending next() calls waiting
- All N calls receive `{done: true, value: undefined}` immediately
- Zero calls receive yielded data values
- This prevents data loss during abort operations

**Timing of Resolution:**
- Pending next() calls resolve at approximately the same time as return()/throw()
- Calls may resolve 0-1ms before the termination method's promise
- Queue drains automatically as part of generator termination sequence
- No explicit coordination or waiting required

**Evidence:** Test 2, Test 5, Test 7, and Test 8 from InterruptibleAsyncGenerator spike (5 pending calls with return(), 5 pending calls with throw(), 100 concurrent calls for FIFO, timing analysis).

## Wrapper Pattern for Immediate Queue Draining

**Problem:** Native generators process all queued next() calls with normal yielded values before termination takes effect.

**Solution:** Wrap generator and call abort() before delegating to native generator.return()/throw():

```typescript
class InterruptibleAsyncGenerator<T> {
  private nativeGenerator: AsyncGenerator<T>;
  private isStopped: boolean = false;

  private async *generatorImpl() {
    while (!this.isStopped) {
      // yield values...
      await this.blockingPromise;
    }
  }

  public [Symbol.asyncIterator]() {
    return {
      next: () => this.nativeGenerator.next(),
      return: (value?: any) => {
        this.abort(); // Set isStopped = true, resolve blockingPromise
        return this.nativeGenerator.return(value);
      },
      throw: (err?: any) => {
        this.abort();
        return this.nativeGenerator.throw(err);
      }
    };
  }
}
```

**Mechanism:**
1. abort() sets isStopped flag and resolves blockingPromise
2. Generator's while loop condition becomes false
3. Generator exits loop and reaches completion
4. Native generator.return()/throw() processes pending next() calls
5. All pending calls receive termination values (not yielded data)

**Result:** Immediate queue draining with zero data values delivered to pending calls.

## Evidence Sources

**Test Files:**
- `plan/spike-async-generator/v2-generator-return-test.ts` - Initial rigorous testing
- `plan/spike-async-generator/v3-generator-return-test.ts` - Async-aware Promise tracking
- `plan/spike-async-generator/v4-generator-return-test.ts` - Code execution after await
- `plan/spike-async-generator/v5-generator-throw-test.ts` - throw() behavior comparison
- `plan/spike-async-generator/v6-generator-fifo-test.ts` - FIFO ordering validation
- `plan/spike-interruptible-generator/interruptible-generator-complete-test.ts` - Wrapper pattern with 8 test scenarios
- `plan/spike-interruptible-generator/spike-report.md` - Complete spike findings

**Key Discoveries:**
- Code after await executes line-by-line before termination takes effect
- Native generators maintain strict FIFO ordering under high concurrency
- Pending next() calls drain automatically during termination (no coordination needed)
- Wrapper pattern with abort() provides immediate queue draining
