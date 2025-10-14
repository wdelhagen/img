# Test Improvement Plan - PromptBuffer Project

**Based on:** Test Quality Audit Report (October 13, 2025)
**Reference Implementation:** plan/prompt-buffer/ref/interruptible-generator-complete-test.ts
**Target:** Address critical and high-priority test quality issues

## Overview

This improvement plan addresses the test quality issues identified in the comprehensive audit, with special attention to the patterns demonstrated in the reference `interruptible-generator-complete-test.ts` file. The plan prioritizes critical compatibility issues and resource management problems that could impact CI/CD reliability.

## 🔴 Critical Priority (Sprint 1)

### 1. Fix Jest Compatibility Issues
**File:** `test/PromptBuffer.test.ts`
**Issue:** Uses deprecated `fail()` function that doesn't exist in Jest 28+
**Lines:** 98, 262

#### Implementation:
```typescript
// BEFORE (Lines 98, 262):
try {
  new PromptBuffer({...});
  fail('Should have thrown validation error');
} catch (error) {
  expect(error).toBeInstanceOf(PromptBufferValidationError);
}

// AFTER - Option 1 (Preferred):
expect(() => new PromptBuffer({
  mode: 'serial',
  formatOutput: undefined as any,
  maxOutputLength: 1000,
  maxBufferLength: 10
})).toThrow(PromptBufferValidationError);

// AFTER - Option 2 (For complex validation):
expect.assertions(2);
try {
  new PromptBuffer({
    mode: 'serial',
    formatOutput: undefined as any,
    maxOutputLength: 1000,
    maxBufferLength: 10
  });
  expect(true).toBe(false); // Should not reach here
} catch (error) {
  expect(error).toBeInstanceOf(PromptBufferValidationError);
  expect((error as PromptBufferValidationError).errors).toContain('formatOutput must be function');
}
```

**Acceptance Criteria:**
- [ ] All tests pass with Jest 28+
- [ ] No usage of `fail()` function
- [ ] Error validation still comprehensive

### 2. Eliminate Global State in Reference Tests
**File:** `plan/prompt-buffer/ref/interruptible-generator-complete-test.ts`
**Issue:** File-level shared state causing test pollution
**Lines:** 18-29

#### Implementation:
```typescript
// BEFORE - Dangerous global state:
let startTime: number;
const logFile = path.join(outputDir, `complete-test-${timestamp}.log`);
const logStream = fs.createWriteStream(logFile, { flags: 'a' });
function log(message: string) {
  const now = Date.now();
  const timestamped = `[T+${now - startTime}ms] ${message}`;
  console.log(timestamped);
  logStream.write(timestamped + '\n');
}

// AFTER - Encapsulated test harness:
class TestHarness {
  private startTime: number;
  private logStream: fs.WriteStream;
  private logFile: string;

  constructor() {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
    const outputDir = path.join(__dirname, 'output');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
    this.logFile = path.join(outputDir, `test-harness-${timestamp}.log`);
    this.logStream = fs.createWriteStream(this.logFile, { flags: 'a' });
    this.startTime = Date.now();
  }

  log(message: string): void {
    const now = Date.now();
    const timestamped = `[T+${now - this.startTime}ms] ${message}`;
    console.log(timestamped);
    this.logStream.write(timestamped + '\n');
  }

  async cleanup(): Promise<void> {
    return new Promise<void>(resolve => {
      this.logStream.end(() => resolve());
    });
  }

  getLogFile(): string {
    return this.logFile;
  }
}

// Usage in tests:
async function runTests() {
  const harness = new TestHarness();

  try {
    harness.log('='.repeat(80));
    harness.log('INTERRUPTIBLE ASYNC GENERATOR COMPLETE TEST SUITE');
    harness.log('='.repeat(80));

    // Run individual test functions, passing harness
    await test1(harness);
    await test2(harness);
    // ... etc

  } finally {
    harness.log('TEST SUITE COMPLETE');
    harness.log(`Full output written to: ${harness.getLogFile()}`);
    await harness.cleanup();
  }
}

async function test1(harness: TestHarness) {
  harness.log('='.repeat(80));
  harness.log('TEST 1: return() immediate return values');
  harness.log('='.repeat(80));

  // ... test implementation using harness.log() ...
}
```

**Acceptance Criteria:**
- [ ] No global mutable state
- [ ] Tests can run in parallel
- [ ] Log files properly cleaned up
- [ ] All existing test functionality preserved

### 3. Fix Resource Leak Patterns in SDK Tests
**File:** `test/PromptBuffer.sdk-integration.test.ts`
**Issue:** `setTimeout(() => buffer.dispose(), N)` can leak if test fails
**Lines:** 84, 110, 135, 152, etc.

#### Implementation:
```typescript
// BEFORE - Risky dispose pattern:
it('should allow SDK to consume PromptBuffer', async () => {
  const buffer = new PromptBuffer<SDKUserMessage>({...});

  buffer.addPrompts([...]);

  setTimeout(() => buffer.dispose(), 100); // DANGEROUS

  const response = await sdk.query(buffer);
  expect(response).toBeDefined();
});

// AFTER - Safe cleanup pattern:
describe('PromptBuffer SDK Integration', () => {
  let buffer: PromptBuffer<SDKUserMessage> | undefined;

  afterEach(async () => {
    if (buffer && buffer.getState() === 'active') {
      await buffer.dispose();
    }
    buffer = undefined;
  });

  it('should allow SDK to consume PromptBuffer', async () => {
    buffer = new PromptBuffer<SDKUserMessage>({
      mode: 'batch',
      separator: '\n\n',
      formatOutput: createClaudeCodeSDKFormatOutput(),
      maxOutputLength: 8000,
      maxBufferLength: 20
    });

    try {
      buffer.addPrompts([
        { prompt: 'SDK-test-batch-001', id: 'test-001' },
        { prompt: 'SDK-test-batch-002', id: 'test-002' },
        { prompt: 'SDK-test-batch-003', id: 'test-003' }
      ]);

      // Controlled disposal
      const disposePromise = new Promise<void>(resolve => {
        setTimeout(() => {
          buffer!.dispose().then(resolve);
        }, 100);
      });

      const response = await sdk.query(buffer);
      await disposePromise; // Ensure dispose completes

      expect(response).toBeDefined();
      expect(response.content).toContain('SDK-test-batch-001');
      expect(response.content).toContain('SDK-test-batch-002');
      expect(response.content).toContain('SDK-test-batch-003');

    } finally {
      // Double-ensure cleanup
      if (buffer.getState() === 'active') {
        await buffer.dispose();
      }
    }
  });
});
```

**Acceptance Criteria:**
- [ ] No resource leaks even if tests fail
- [ ] `afterEach` cleanup handles all cases
- [ ] Disposal timing still works for SDK consumption

## 🟡 High Priority (Sprint 2)

### 4. Establish Test Data Naming Convention
**Files:** All test files
**Issue:** Generic test data makes tracing leaks difficult

#### Implementation:
Create `test/test-data-factory.ts`:
```typescript
export class TestDataFactory {
  private static counter = 0;

  static createPromptItem(context: string, description: string): PromptBufferItem {
    const id = ++TestDataFactory.counter;
    return {
      prompt: `${context}-${description}-${String(id).padStart(3, '0')}`,
      id: `test-${context}-${id}`
    };
  }

  static createPromptItems(context: string, descriptions: string[]): PromptBufferItem[] {
    return descriptions.map(desc => TestDataFactory.createPromptItem(context, desc));
  }

  static reset() {
    TestDataFactory.counter = 0;
  }
}

// Usage in tests:
beforeEach(() => {
  TestDataFactory.reset();
});

it('should add single prompt', () => {
  const buffer = new PromptBuffer({...});
  const item = TestDataFactory.createPromptItem('PromptBuffer-test', 'addPrompt-basic');
  // item = { prompt: 'PromptBuffer-test-addPrompt-basic-001', id: 'test-PromptBuffer-test-1' }

  buffer.addPrompt(item);
  expect(buffer.getBufferLength()).toBe(1);
  expect(buffer.getBufferContents()[0]).toEqual(item);
});
```

**Acceptance Criteria:**
- [ ] All test data traceable to specific tests
- [ ] No generic strings like `'Test prompt'`, `'Hello world'`
- [ ] Factory pattern reusable across all test files

### 5. Break Down Mega-Tests in Reference File
**File:** `plan/prompt-buffer/ref/interruptible-generator-complete-test.ts`
**Issue:** Tests 7-9 are 100+ lines each, hard to debug failures
**Lines:** 457-583, 588-688, 690-830

#### Implementation:
```typescript
// BEFORE - Mega-test:
async function test7() {
  // 126 lines of complex logic testing multiple concerns
}

// AFTER - Focused tests:
describe('FIFO Bidirectional Blocking', () => {
  let harness: TestHarness;

  beforeEach(() => {
    harness = new TestHarness();
  });

  afterEach(async () => {
    await harness.cleanup();
  });

  it('should maintain FIFO order when producer is faster than consumer', async () => {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    // Add values quickly
    genInstance.unblockAndQueue([1, 2, 3, 4, 5]);

    // Consume slowly with delays
    const results = [];
    for (let i = 0; i < 5; i++) {
      const result = await generator.next();
      results.push(result.value);
      await delay(20); // Simulate slow consumer
    }

    expect(results).toEqual([1, 2, 3, 4, 5]);
    harness.log('✅ PASS: FIFO maintained with fast producer');
  });

  it('should maintain FIFO order when consumer is faster than producer', async () => {
    const genInstance = new InterruptibleAsyncGenerator<number>();
    const generator = genInstance[Symbol.asyncIterator]();

    // Start consuming immediately (consumer faster)
    const consumePromises = [];
    for (let i = 0; i < 5; i++) {
      consumePromises.push(generator.next().then(r => r.value));
    }

    // Add values slowly
    for (let i = 1; i <= 5; i++) {
      await delay(20); // Simulate slow producer
      genInstance.unblockAndQueue([i]);
    }

    const results = await Promise.all(consumePromises);
    expect(results).toEqual([1, 2, 3, 4, 5]);
    harness.log('✅ PASS: FIFO maintained with fast consumer');
  });

  it('should handle alternating blocking without data loss', async () => {
    // Test alternating producer/consumer blocking
    // Focused on data integrity during state transitions
  });

  it('should resolve pending calls correctly on return()', async () => {
    // Focused test for return() with pending calls
    // Extracted from original Test 8
  });
});
```

**Acceptance Criteria:**
- [ ] Each test validates single concern
- [ ] Test failures clearly indicate which aspect failed
- [ ] All original test coverage preserved
- [ ] Tests can run independently

### 6. Add Explicit Resource Cleanup Verification
**Files:** `test/PromptBuffer.test.ts`, `test/PromptBuffer.integration.test.ts`
**Issue:** Tests don't verify memory leak prevention

#### Implementation:
```typescript
describe('Resource Management', () => {
  it('should remove all event listeners after dispose', async () => {
    const controller = new AbortController();
    const buffer = new PromptBuffer({...});

    // Start iterator with abort signal
    const iterator = buffer[Symbol.asyncIterator](controller.signal);

    // Verify listener attached (implementation detail, but important)
    // Note: This requires exposing listener count or using a test double

    await buffer.dispose();

    // Verify cleanup promise resolved
    const cleanupResult = await buffer.onCleanupComplete();
    expect(cleanupResult).toBeDefined();

    // Verify state
    expect(buffer.getState()).toBe('aborted');

    // Subsequent operations should fail cleanly
    expect(() => buffer.addPrompt({ prompt: 'test' }))
      .toThrow(PromptBufferStateError);
  });

  it('should handle multiple dispose calls idempotently', async () => {
    const buffer = new PromptBuffer({...});
    await buffer.dispose('first');
    await buffer.dispose('second');

    const cleanupResult = await buffer.onCleanupComplete();
    expect(cleanupResult).toBe('first'); // First reason wins
  });

  it('should complete cleanup even if iterator not started', async () => {
    const buffer = new PromptBuffer({...});
    await buffer.dispose();

    const cleanupResult = await buffer.onCleanupComplete();
    expect(cleanupResult).toBeDefined();
  });
});
```

## 🟢 Medium Priority (Sprint 3-4)

### 7. Migrate to Fake Timers for Timing Tests
**Files:** Integration and reference tests
**Issue:** Real timing makes tests slow and potentially flaky

#### Implementation:
```typescript
describe('Concurrent Operations', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.runOnlyPendingTimers();
    jest.useRealTimers();
  });

  it('should handle abort during concurrent operations', async () => {
    const buffer = new PromptBuffer({...});
    const controller = new AbortController();
    const iterator = buffer[Symbol.asyncIterator](controller.signal);

    // Start consumption
    const consumePromise = consumeIterator(iterator);

    // Add items synchronously (no real timing needed)
    const items = [
      TestDataFactory.createPromptItem('concurrent-abort', 'item-1'),
      TestDataFactory.createPromptItem('concurrent-abort', 'item-2'),
      TestDataFactory.createPromptItem('concurrent-abort', 'item-3')
    ];

    items.forEach(item => {
      try {
        buffer.addPrompt(item);
      } catch (error) {
        // Expected after abort
      }
    });

    // Abort immediately (no setTimeout needed)
    controller.abort('Test abort');

    // Advance timers minimally for async operations
    jest.advanceTimersByTime(10);

    const results = await consumePromise;
    expect(buffer.getState()).toBe('aborted');
    expect(results.length).toBeGreaterThanOrEqual(0);
  }, 1000); // Much shorter timeout
});
```

### 8. Add Performance Budget Tests
**Issue:** Design spec mentions performance requirements but no tests verify them

#### Implementation:
```typescript
describe('Performance Requirements', () => {
  beforeEach(() => {
    jest.useRealTimers(); // Need real timing for performance tests
  });

  it('should abort within 10ms of signal', async () => {
    const buffer = new PromptBuffer({...});
    const controller = new AbortController();
    buffer[Symbol.asyncIterator](controller.signal);

    const startTime = performance.now();
    controller.abort();

    // Wait for state change
    while (buffer.getState() === 'active') {
      await new Promise(resolve => setTimeout(resolve, 1));
      if (performance.now() - startTime > 50) break; // Safety timeout
    }

    const elapsed = performance.now() - startTime;
    expect(elapsed).toBeLessThan(10);
    expect(buffer.getState()).toBe('aborted');
  });

  it('should handle 50 concurrent addPrompt calls within 200ms', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 100
    });

    const startTime = performance.now();

    const promises = [];
    for (let i = 0; i < 50; i++) {
      promises.push(Promise.resolve().then(() => {
        buffer.addPrompt(TestDataFactory.createPromptItem('perf-test', `concurrent-${i}`));
      }));
    }

    await Promise.all(promises);

    const elapsed = performance.now() - startTime;
    expect(elapsed).toBeLessThan(200);
    expect(buffer.getBufferLength()).toBe(50);
  });
});
```

### 9. Create Test Helper Library
**Issue:** Common patterns repeated across test files

#### Implementation:
Create `test/helpers/test-helpers.ts`:
```typescript
export const TestHelpers = {
  timing: {
    ASYNC_TICK: 10,
    CONSUMER_DELAY: 50,
    ABORT_DELAY: 100,
    DISPOSE_DELAY: 100,
    STREAM_DISPOSE_DELAY: 300
  },

  createTestBuffer<T>(overrides: Partial<PromptBufferConfig<T>> = {}): PromptBuffer<T> {
    return new PromptBuffer<T>({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }) as T,
      maxOutputLength: 1000,
      maxBufferLength: 10,
      ...overrides
    });
  },

  async cleanupBuffer<T>(buffer: PromptBuffer<T>): Promise<void> {
    if (buffer.getState() === 'active') {
      await buffer.dispose();
    }
  },

  createMockLogger(): Logger & { calls: Array<{level: string, message: string, data?: any}> } {
    const calls: Array<{level: string, message: string, data?: any}> = [];
    return {
      calls,
      debug: (message: string, data?: any) => calls.push({level: 'debug', message, data}),
      warn: (message: string, data?: any) => calls.push({level: 'warn', message, data}),
      error: (message: string, data?: any) => calls.push({level: 'error', message, data})
    };
  },

  async waitForState<T>(buffer: PromptBuffer<T>, state: PromptBufferState, timeout = 1000): Promise<void> {
    const start = Date.now();
    while (buffer.getState() !== state) {
      if (Date.now() - start > timeout) {
        throw new Error(`Timeout waiting for state ${state}, current: ${buffer.getState()}`);
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
};
```

## Implementation Timeline

### Sprint 1 (Week 1-2)
- [ ] Fix Jest compatibility issues
- [ ] Eliminate global state in reference tests
- [ ] Fix SDK test resource leak patterns
- [ ] Create test harness class
- [ ] Establish cleanup verification patterns

### Sprint 2 (Week 3-4)
- [ ] Implement test data factory
- [ ] Update all test files to use unique test data
- [ ] Break down mega-tests into focused tests
- [ ] Add resource cleanup verification tests
- [ ] Create initial test helper library

### Sprint 3 (Week 5-6)
- [ ] Migrate integration tests to fake timers
- [ ] Add performance budget tests
- [ ] Expand test helper library
- [ ] Add log file cleanup automation
- [ ] Create test execution documentation

### Sprint 4 (Week 7-8)
- [ ] Add E2E tests with real Claude SDK
- [ ] Performance optimization based on budget tests
- [ ] Final documentation and review
- [ ] Team training on new test patterns

## Success Metrics

### Quality Gates
- [ ] All 114 existing tests continue to pass
- [ ] Test suite passes on Jest 28+
- [ ] No resource leaks detectable in CI
- [ ] Test execution time remains under 10 seconds
- [ ] All critical and high-priority issues resolved

### Maintainability Improvements
- [ ] Test failure diagnosis time reduced by 50%
- [ ] New test creation follows established patterns
- [ ] Resource cleanup verified automatically
- [ ] Performance regressions caught by tests
- [ ] CI/CD flakiness eliminated

## Conclusion

This improvement plan addresses the key issues identified in the test quality audit while preserving the excellent behavioral testing and comprehensive coverage that makes the PromptBuffer test suite effective. The plan emphasizes reliability and maintainability improvements that will pay dividends as the project grows.

The reference `interruptible-generator-complete-test.ts` provides excellent examples of thorough async generator testing but needs structural improvements to eliminate shared state and reduce complexity. The patterns from this file should be extracted and applied consistently across the test suite while addressing the identified anti-patterns.

By following this plan, the test suite will maintain its current high quality while becoming more reliable, maintainable, and suitable for CI/CD environments.