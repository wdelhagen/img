# Async Generator Termination Behavior Reference

## Generator Suspension States

Async generators exist in one of four states:

1. **Not Started** - Object created via `gen()`, body has not executed
2. **Suspended at `yield`** - Generator yielded a value, waiting for consumer to call `.next()`
3. **Suspended at `await`** - Generator waiting for a promise to resolve
4. **Completed** - Generator has returned or thrown

## Termination Method Behavior

### `.return()` Behavior by State

**Not Started:**
- Returns Promise that resolves immediately with `{done: true}`
- Generator body never executes
- Finally block never executes
- Generator permanently marked as completed

**Suspended at `yield`:**
- Returns Promise that resolves immediately with `{done: true}`
- Finally block executes immediately
- Generator completes

**Suspended at `await`:**
- Returns Promise that remains **pending** (does not resolve)
- Promise does NOT resolve until the awaited promise resolves
- Generator remains suspended until awaited promise settles
- Once awaited promise resolves: generator executes **all code line-by-line** until the next suspension point (yield/return/end)
- At suspension point: `.return()` takes effect, finally block executes, returned Promise resolves with `{done: true}`

**Completed:**
- Returns Promise that resolves immediately with `{done: true}`
- No side effects

### `.throw()` Behavior by State

**Not Started:**
- Throws error immediately to caller (NOT caught by generator)
- Generator body never executes
- Finally block never executes
- Error propagates synchronously

**Suspended at `yield`:**
- Returns Promise that resolves immediately with `{done: true}`
- Catch block executes immediately (if present)
- Finally block executes immediately
- Generator completes

**Suspended at `await`:**
- Returns Promise that remains **pending** (does not resolve)
- Identical timing behavior to `.return()` in this state
- Promise does NOT resolve until the awaited promise resolves
- Once awaited promise resolves: generator executes **all code line-by-line** until the next suspension point
- At suspension point: `.throw()` takes effect, catch block executes (if present), finally block executes, returned Promise resolves

**Completed:**
- Throws TypeError: "Generator is already finished"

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

## Evidence Sources

**Test Files:**
- `v2-generator-return-test.ts` - Initial rigorous testing
- `v3-generator-return-test.ts` - Async-aware Promise tracking
- `v4-generator-return-test.ts` - Focused test on code execution after await (5 lines of code executing simultaneously)
- `v5-generator-throw-test.ts` - `.throw()` behavior comparison showing identical timing to `.return()`

**Key Discovery:** Two-promise test pattern and precise timestamping revealed that code after `await` executes line-by-line to completion before termination methods take effect.
