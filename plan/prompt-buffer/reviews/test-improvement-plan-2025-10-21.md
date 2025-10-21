# PromptBuffer Test Improvement Plan

**Date:** 2025-10-21
**Based on:** Comprehensive Test Quality Audit Report
**Reference Standard:** `plan/prompt-buffer/ref/interruptible-generator-complete-test.ts`
**Design Spec:** `plan/prompt-buffer/design-prompt-buffer.md`

---

## Executive Summary

This plan addresses the critical testing gaps identified in the comprehensive audit of the PromptBuffer test suite. The current test coverage is ~65% with a MEDIUM-HIGH risk level. This plan provides a phased approach to achieve >90% coverage and LOW risk level.

**Key Priorities:**
1. **Real SDK Integration** - Replace all mock SDK tests with actual @anthropic-ai/sdk integration
2. **Concurrency Patterns** - Implement comprehensive concurrency testing from reference example
3. **Edge Case Coverage** - Add missing boundary conditions and error scenarios

**Estimated Total Effort:** 10-12 days
**Target Completion:** 3 sprints (Priority 1-3)

---

## Reference Test Patterns to Implement

The reference example `interruptible-generator-complete-test.ts` demonstrates 9 comprehensive test patterns. Currently, only 3-4 are implemented for PromptBuffer.

### Pattern Mapping

| Reference Pattern | Current Status | Priority | File to Add |
|------------------|----------------|----------|-------------|
| **Test 1:** return() immediate return values | ⚠️ Partial | P2 | integration |
| **Test 2:** return() with pending next() calls | ❌ Missing | P2 | integration |
| **Test 3:** return() with subsequent next() calls | ❌ Missing | P2 | integration |
| **Test 4:** throw() immediate return values | ⚠️ Partial | P2 | integration |
| **Test 5:** throw() with pending next() calls | ❌ Missing | P2 | integration |
| **Test 6:** throw() with subsequent next() calls | ❌ Missing | P2 | integration |
| **Test 7:** FIFO Bidirectional Blocking | ❌ Missing | P1 | NEW FILE |
| **Test 8:** Timing of pending call resolution | ❌ Missing | P1 | NEW FILE |
| **Test 9:** Buffer clearing with concurrency | ❌ Missing | P1 | integration |

---

## Phase 1: Critical Gaps (Sprint 1 - 5-6 days)

### 1.1 Real SDK Integration Suite
**Priority:** P1 - CRITICAL
**Effort:** 2-3 days
**Risk if not fixed:** Complete production failure
**File:** Create `test/PromptBuffer.real-sdk-integration.test.ts`

#### Test Cases to Add

```typescript
// test/PromptBuffer.real-sdk-integration.test.ts

import { Anthropic, MessageParam } from '@anthropic-ai/sdk';
import { PromptBuffer } from '../src/PromptBuffer';

describe('PromptBuffer Real SDK Integration', () => {
  let client: Anthropic;

  beforeAll(() => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      console.warn('⚠️  Skipping real SDK tests - set ANTHROPIC_API_KEY');
      return;
    }
    client = new Anthropic({ apiKey });
  });

  describe('Basic SDK Consumption', () => {
    it('CRITICAL: should verify SDK accepts minimal MessageParam format', async () => {
      // CRITICAL TEST - Validates core assumption about SDK message format
      const buffer = new PromptBuffer<MessageParam>({
        mode: 'serial',
        formatOutput: (content: string): MessageParam => ({
          role: 'user',
          content: content
        }),
        maxOutputLength: 1000,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'Hello, Claude!' });
      setTimeout(() => buffer.dispose(), 100);

      // If SDK rejects our format, this will throw
      const response = await client.messages.create({
        model: 'claude-sonnet-4',
        max_tokens: 100,
        messages: buffer
      });

      expect(response.content[0].type).toBe('text');
      expect(response.content[0].text).toBeTruthy();
    });

    it('should work with SDK streaming mode', async () => {
      const buffer = new PromptBuffer<MessageParam>({
        mode: 'serial',
        formatOutput: (content: string): MessageParam => ({
          role: 'user',
          content: content
        }),
        maxOutputLength: 1000,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'Count to 3' });
      setTimeout(() => buffer.dispose(), 100);

      const stream = await client.messages.create({
        model: 'claude-sonnet-4',
        max_tokens: 100,
        messages: buffer,
        stream: true
      });

      let responseText = '';
      for await (const event of stream) {
        if (event.type === 'content_block_delta' &&
            event.delta.type === 'text_delta') {
          responseText += event.delta.text;
        }
      }

      expect(responseText.length).toBeGreaterThan(0);
    });

    it('should handle batch mode with SDK', async () => {
      const buffer = new PromptBuffer<MessageParam>({
        mode: 'batch',
        separator: '\n',
        formatOutput: (content: string): MessageParam => ({
          role: 'user',
          content: content
        }),
        maxOutputLength: 2000,
        maxBufferLength: 10
      });

      buffer.addPrompts([
        { prompt: 'First question' },
        { prompt: 'Second question' },
        { prompt: 'Third question' }
      ]);
      setTimeout(() => buffer.dispose(), 100);

      const response = await client.messages.create({
        model: 'claude-sonnet-4',
        max_tokens: 200,
        messages: buffer
      });

      expect(response.content[0].type).toBe('text');
    });
  });

  describe('SDK Error Scenarios', () => {
    it('should handle SDK authentication errors', async () => {
      const badClient = new Anthropic({ apiKey: 'invalid-key' });

      const buffer = new PromptBuffer<MessageParam>({
        mode: 'serial',
        formatOutput: (content: string): MessageParam => ({
          role: 'user',
          content: content
        }),
        maxOutputLength: 1000,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'Test' });
      setTimeout(() => buffer.dispose(), 100);

      await expect(badClient.messages.create({
        model: 'claude-sonnet-4',
        max_tokens: 50,
        messages: buffer
      })).rejects.toThrow();

      // Verify buffer state preserved
      expect(buffer.getState()).toBe('aborted');
    });

    it('should handle SDK network timeout', async () => {
      const buffer = new PromptBuffer<MessageParam>({
        mode: 'serial',
        formatOutput: (content: string): MessageParam => ({
          role: 'user',
          content: content
        }),
        maxOutputLength: 1000,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'Test' });

      const controller = new AbortController();
      setTimeout(() => controller.abort(), 100); // Abort quickly

      await expect(client.messages.create({
        model: 'claude-sonnet-4',
        max_tokens: 1000,
        messages: buffer,
        signal: controller.signal
      })).rejects.toThrow();

      expect(buffer.getState()).toBe('aborted');
    });
  });

  describe('SDK AbortSignal Integration', () => {
    it('should abort SDK stream when signal aborted', async () => {
      const buffer = new PromptBuffer<MessageParam>({
        mode: 'serial',
        formatOutput: (content: string): MessageParam => ({
          role: 'user',
          content: content
        }),
        maxOutputLength: 1000,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'Write a long story' });

      const controller = new AbortController();

      const streamPromise = client.messages.create({
        model: 'claude-sonnet-4',
        max_tokens: 1000,
        messages: buffer,
        stream: true,
        signal: controller.signal
      });

      // Abort after stream starts
      setTimeout(() => {
        controller.abort();
        buffer.dispose();
      }, 500);

      await expect((async () => {
        const stream = await streamPromise;
        for await (const event of stream) {
          // Should abort during iteration
        }
      })()).rejects.toThrow();
    });
  });
});
```

**Implementation Notes:**
- Tests require `ANTHROPIC_API_KEY` environment variable
- Skip gracefully if API key not available
- Use small `max_tokens` to minimize API costs
- Add retry logic for flaky network conditions
- Track API usage in CI/CD budget

---

### 1.2 FIFO Bidirectional Blocking Test
**Priority:** P1 - CRITICAL
**Effort:** 1 day
**Risk if not fixed:** Data loss or ordering bugs under concurrent load
**File:** Create `test/PromptBuffer.concurrency.test.ts`

#### Test Implementation (Reference Test 7 Pattern)

```typescript
// test/PromptBuffer.concurrency.test.ts

import { PromptBuffer } from '../src/PromptBuffer';

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

describe('PromptBuffer Concurrency Tests', () => {
  describe('FIFO Bidirectional Blocking (Reference Test 7)', () => {
    it('should maintain FIFO ordering with independent producer/consumer', async () => {
      const buffer = new PromptBuffer({
        mode: 'serial',
        formatOutput: (content: string) => ({ content }),
        maxOutputLength: 10000,
        maxBufferLength: 200
      });

      const iterator = buffer[Symbol.asyncIterator]();

      let producedCount = 0;
      let consumedCount = 0;
      const results: any[] = [];
      let maxConsumerAhead = 0;
      let maxProducerAhead = 0;

      // Independent producer with variable timing (0-50ms)
      const producerInterval = setInterval(() => {
        if (producedCount >= 100) {
          clearInterval(producerInterval);
          buffer.dispose();
          return;
        }

        const batchSize = Math.floor(Math.random() * 3) + 1; // 1-3 items
        const batch = [];
        for (let i = 0; i < batchSize && producedCount < 100; i++) {
          producedCount++;
          batch.push({
            prompt: `Item ${producedCount}`,
            id: `item-${producedCount}`
          });
        }

        buffer.addPrompts(batch);

        // Track blocking metrics
        const consumerAhead = consumedCount - producedCount;
        const producerAhead = producedCount - consumedCount;
        if (consumerAhead > maxConsumerAhead) {
          maxConsumerAhead = consumerAhead;
        }
        if (producerAhead > maxProducerAhead) {
          maxProducerAhead = producerAhead;
        }
      }, Math.random() * 50);

      // Independent consumer with variable timing (0-40ms)
      const consumerPromise = (async () => {
        for (let i = 0; i < 100; i++) {
          await delay(Math.random() * 40);
          const result = await iterator.next();
          if (!result.done) {
            consumedCount++;
            results.push(result.value);
          }
        }
      })();

      await consumerPromise;
      clearInterval(producerInterval);

      // Verify no data loss
      expect(results).toHaveLength(100);

      // Verify all unique values received
      const uniqueContents = new Set(results.map(r => r.content));
      expect(uniqueContents.size).toBe(100);

      // Verify FIFO ordering
      results.forEach((result, index) => {
        expect(result.content).toBe(`Item ${index + 1}`);
      });

      // Verify bidirectional blocking occurred
      console.log(`Max consumer ahead (blocked): ${maxConsumerAhead}`);
      console.log(`Max producer ahead (queued): ${maxProducerAhead}`);

      // At least one side should have blocked
      expect(Math.max(maxConsumerAhead, maxProducerAhead)).toBeGreaterThan(0);
    }, 30000); // 30s timeout for this test
  });
});
```

**Key Verification Points:**
1. ✅ No data loss (100 items in, 100 out)
2. ✅ No duplicates (100 unique values)
3. ✅ FIFO ordering maintained
4. ✅ Bidirectional blocking demonstrated

---

### 1.3 Output Limit Validation
**Priority:** P1 - CRITICAL
**Effort:** 1 day
**Risk if not fixed:** Incorrect limit enforcement
**File:** `test/PromptBuffer.test.ts`

#### Tests to Add

```typescript
describe('Output Limit Validation', () => {
  describe('Serial Mode Output Limits', () => {
    it('should throw when single prompt exceeds maxOutputLength', () => {
      const buffer = new PromptBuffer({
        mode: 'serial',
        formatOutput: (content: string) => content,
        maxOutputLength: 50,
        maxBufferLength: 10
      });

      const longPrompt = 'x'.repeat(51);

      expect(() => buffer.addPrompt({ prompt: longPrompt }))
        .toThrow(PromptBufferOutputLimitError);
    });

    it('should include correct metadata in output limit error', () => {
      const buffer = new PromptBuffer({
        mode: 'serial',
        formatOutput: (content: string) => content,
        maxOutputLength: 50,
        maxBufferLength: 10
      });

      try {
        buffer.addPrompt({ prompt: 'x'.repeat(51) });
        fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(PromptBufferOutputLimitError);
        expect(error.attemptedLength).toBe(51);
        expect(error.maxOutputLength).toBe(50);
      }
    });

    it('should accept prompt exactly at maxOutputLength', () => {
      const buffer = new PromptBuffer({
        mode: 'serial',
        formatOutput: (content: string) => content,
        maxOutputLength: 50,
        maxBufferLength: 10
      });

      expect(() => buffer.addPrompt({ prompt: 'x'.repeat(50) }))
        .not.toThrow();
    });
  });

  describe('Batch Mode Output Limits', () => {
    it('should calculate total length with separators correctly', () => {
      const buffer = new PromptBuffer({
        mode: 'batch',
        separator: ' | ', // 3 characters
        formatOutput: (content: string) => content,
        maxOutputLength: 100,
        maxBufferLength: 10
      });

      // First item: 40 chars
      buffer.addPrompt({ prompt: 'x'.repeat(40) });

      // Second item: 40 chars
      // Total: 40 + 3 + 40 = 83 chars
      buffer.addPrompt({ prompt: 'y'.repeat(40) });

      // Third item: 20 chars
      // Total would be: 83 + 3 + 20 = 106 chars (exceeds 100)
      expect(() => buffer.addPrompt({ prompt: 'z'.repeat(20) }))
        .toThrow(PromptBufferOutputLimitError);
    });

    it('should verify error has correct calculated length', () => {
      const buffer = new PromptBuffer({
        mode: 'batch',
        separator: ' | ', // 3 chars
        formatOutput: (content: string) => content,
        maxOutputLength: 100,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'x'.repeat(40) });
      buffer.addPrompt({ prompt: 'y'.repeat(40) });
      // Current: 40 + 3 + 40 = 83

      try {
        buffer.addPrompt({ prompt: 'z'.repeat(20) });
        fail('Should have thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(PromptBufferOutputLimitError);
        // 83 + 3 + 20 = 106
        expect(error.attemptedLength).toBe(106);
        expect(error.maxOutputLength).toBe(100);
      }
    });

    it('should handle exact boundary correctly', () => {
      const buffer = new PromptBuffer({
        mode: 'batch',
        separator: ' ',
        formatOutput: (content: string) => content,
        maxOutputLength: 100,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'x'.repeat(50) }); // 50
      // 50 + 1 + 49 = 100 exactly
      expect(() => buffer.addPrompt({ prompt: 'y'.repeat(49) }))
        .not.toThrow();

      expect(buffer.getBufferLength()).toBe(2);
    });

    it('should reject one char over limit', () => {
      const buffer = new PromptBuffer({
        mode: 'batch',
        separator: ' ',
        formatOutput: (content: string) => content,
        maxOutputLength: 100,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'x'.repeat(50) }); // 50
      // 50 + 1 + 50 = 101 (one over)
      expect(() => buffer.addPrompt({ prompt: 'y'.repeat(50) }))
        .toThrow(PromptBufferOutputLimitError);
    });

    it('should handle Unicode separators correctly', () => {
      const buffer = new PromptBuffer({
        mode: 'batch',
        separator: ' 🔥 ', // Multi-byte emoji (length = 5 in JS)
        formatOutput: (content: string) => content,
        maxOutputLength: 100,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'x'.repeat(40) }); // 40
      buffer.addPrompt({ prompt: 'y'.repeat(40) }); // 40
      // 40 + 5 + 40 = 85

      expect(buffer.getBufferLength()).toBe(2);
    });
  });
});
```

---

## Phase 2: High Priority (Sprint 2 - 5-6 days)

### 2.1 Pending Call Resolution Timing
**Priority:** P2 - HIGH
**Effort:** 1 day
**File:** `test/PromptBuffer.concurrency.test.ts`

#### Test Implementation (Reference Test 8 Pattern)

```typescript
describe('Timing of Pending Call Resolution (Reference Test 8)', () => {
  it('should resolve pending next() calls before return() completes', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const iterator = buffer[Symbol.asyncIterator]();

    // Add and consume initial values
    buffer.addPrompts([
      { prompt: '1' },
      { prompt: '2' },
      { prompt: '3' }
    ]);

    await iterator.next();
    await iterator.next();
    await iterator.next();
    // Buffer now empty and blocked

    // Queue 5 pending next() calls
    const pendingCalls: Array<{
      id: number;
      promise: Promise<any>;
      resolvedAt?: number;
    }> = [];

    const startTime = Date.now();

    for (let i = 0; i < 5; i++) {
      const callId = i + 1;
      const promise = iterator.next().then(result => {
        pendingCalls[i].resolvedAt = Date.now() - startTime;
        return result;
      });
      pendingCalls.push({ id: callId, promise });
    }

    // Wait a bit to ensure calls are queued
    await delay(50);

    // Call return()
    let returnResolvedAt: number;
    const returnPromise = iterator.return().then(result => {
      returnResolvedAt = Date.now() - startTime;
      return result;
    });

    await returnPromise;
    await Promise.all(pendingCalls.map(c => c.promise));

    // Verify all pending calls resolved before or with return()
    pendingCalls.forEach(call => {
      expect(call.resolvedAt).toBeLessThanOrEqual(returnResolvedAt! + 50);
    });

    // Verify all got done status
    const results = await Promise.all(pendingCalls.map(c => c.promise));
    results.forEach(result => {
      expect(result.done).toBe(true);
      expect(result.value).toBeUndefined();
    });
  });

  it('should resolve pending next() calls before throw() rejects', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const iterator = buffer[Symbol.asyncIterator]();

    buffer.addPrompts([{ prompt: '1' }, { prompt: '2' }, { prompt: '3' }]);
    await iterator.next();
    await iterator.next();
    await iterator.next();

    // Queue pending calls
    const pendingCalls: Array<{
      promise: Promise<any>;
      resolvedAt?: number;
    }> = [];

    const startTime = Date.now();

    for (let i = 0; i < 5; i++) {
      const promise = iterator.next().then(result => {
        pendingCalls[i].resolvedAt = Date.now() - startTime;
        return result;
      });
      pendingCalls.push({ promise });
    }

    await delay(50);

    // Call throw()
    let throwRejectedAt: number;
    const throwPromise = iterator.throw(new Error('TEST_ERROR')).catch(error => {
      throwRejectedAt = Date.now() - startTime;
      return error;
    });

    await throwPromise;
    await Promise.all(pendingCalls.map(c => c.promise));

    // Verify timing
    pendingCalls.forEach(call => {
      expect(call.resolvedAt).toBeLessThanOrEqual(throwRejectedAt! + 50);
    });
  });
});
```

---

### 2.2 Pause/Restart Patterns
**Priority:** P2 - HIGH
**Effort:** 1 day
**File:** `test/PromptBuffer.integration.test.ts`

#### Tests to Add (Reference Tests 2 & 5 Pattern)

```typescript
describe('Pause/Restart Patterns', () => {
  it('should correctly unblock and resume after adding data (return pattern)', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 20
    });

    const iterator = buffer[Symbol.asyncIterator]();

    // Add initial batch
    buffer.addPrompts([
      { prompt: '1' }, { prompt: '2' }, { prompt: '3' },
      { prompt: '4' }, { prompt: '5' }
    ]);

    // Consume all
    for (let i = 0; i < 5; i++) {
      await iterator.next();
    }
    // Generator now blocked (empty buffer)

    // Queue 2 next() calls
    const call1 = iterator.next();
    const call2 = iterator.next();

    // Add data to unblock
    buffer.addPrompts([{ prompt: '6' }, { prompt: '7' }]);

    // Verify calls resolve with correct values
    const result1 = await call1;
    const result2 = await call2;

    expect(result1.value.content).toBe('6');
    expect(result2.value.content).toBe('7');

    // Generator blocked again
    // Queue 5 more calls
    const pending = [
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next()
    ];

    // Call return() while blocked
    const returnResult = await iterator.return('TERMINATED');
    expect(returnResult.done).toBe(true);
    expect(returnResult.value).toBe('TERMINATED');

    // Verify all pending resolve with done
    const results = await Promise.all(pending);
    results.forEach(result => {
      expect(result.done).toBe(true);
      expect(result.value).toBeUndefined();
    });
  });

  it('should correctly unblock and resume after adding data (throw pattern)', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 20
    });

    const iterator = buffer[Symbol.asyncIterator]();

    buffer.addPrompts([
      { prompt: '1' }, { prompt: '2' }, { prompt: '3' },
      { prompt: '4' }, { prompt: '5' }
    ]);

    for (let i = 0; i < 5; i++) {
      await iterator.next();
    }

    // Pause/restart with data
    const call1 = iterator.next();
    const call2 = iterator.next();

    buffer.addPrompts([{ prompt: '6' }, { prompt: '7' }]);

    const result1 = await call1;
    const result2 = await call2;

    expect(result1.value.content).toBe('6');
    expect(result2.value.content).toBe('7');

    // Queue pending calls
    const pending = [
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next(),
      iterator.next()
    ];

    // Throw while blocked
    await expect(iterator.throw(new Error('TEST_ERROR')))
      .rejects.toThrow('TEST_ERROR');

    // Verify pending calls resolve
    const results = await Promise.all(pending);
    results.forEach(result => {
      expect(result.done).toBe(true);
    });
  });
});
```

---

### 2.3 Subsequent Calls After Termination
**Priority:** P2 - HIGH
**Effort:** 0.5 days
**File:** `test/PromptBuffer.integration.test.ts`

#### Tests to Add (Reference Tests 3 & 6 Pattern)

```typescript
describe('Subsequent Calls After Termination', () => {
  it('should return done for next() after return()', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const iterator = buffer[Symbol.asyncIterator]();

    // Call return()
    const returnResult = await iterator.return('TERMINATED');
    expect(returnResult.done).toBe(true);
    expect(returnResult.value).toBe('TERMINATED');

    // Call next() multiple times
    const next1 = await iterator.next();
    expect(next1.done).toBe(true);
    expect(next1.value).toBeUndefined();

    const next2 = await iterator.next();
    expect(next2.done).toBe(true);
    expect(next2.value).toBeUndefined();

    const next3 = await iterator.next();
    expect(next3.done).toBe(true);
    expect(next3.value).toBeUndefined();
  });

  it('should return done for next() after throw()', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const iterator = buffer[Symbol.asyncIterator]();

    // Call throw()
    await expect(iterator.throw(new Error('TEST_ERROR')))
      .rejects.toThrow('TEST_ERROR');

    // Subsequent next() calls should return done
    const next1 = await iterator.next();
    expect(next1.done).toBe(true);
    expect(next1.value).toBeUndefined();

    const next2 = await iterator.next();
    expect(next2.done).toBe(true);
    expect(next2.value).toBeUndefined();
  });

  it('should handle return() in different states correctly', async () => {
    // Test from Reference Test 1
    const buffer1 = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const iter1 = buffer1[Symbol.asyncIterator]();

    // Active state
    const result1 = await iter1.return('VALUE');
    expect(result1.done).toBe(true);
    expect(result1.value).toBe('VALUE');

    // Aborted state - second return()
    const result2 = await iter1.return('SECOND');
    expect(result2.done).toBe(true);
    expect(result2.value).toBe('SECOND');

    // Terminated state (after throw)
    const buffer2 = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const iter2 = buffer2[Symbol.asyncIterator]();

    await expect(iter2.throw(new Error('ERROR'))).rejects.toThrow();

    const result3 = await iter2.return('VALUE');
    expect(result3.done).toBe(true);
    expect(result3.value).toBe('VALUE');
  });
});
```

---

### 2.4 Buffer Clearing Concurrency
**Priority:** P2 - HIGH
**Effort:** 1 day
**File:** `test/PromptBuffer.concurrency.test.ts`

#### Test Implementation (Reference Test 9 Pattern)

```typescript
describe('Buffer Clearing with Concurrency (Reference Test 9)', () => {
  it('should handle clearBuffer during concurrent operations without corruption', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 10000,
      maxBufferLength: 200
    });

    const iterator = buffer[Symbol.asyncIterator]();

    let addedCount = 0;
    const clearedValues: string[] = [];
    let clearCheckpoint = 30;
    let expectedCount = 100;

    // Producer
    const producerInterval = setInterval(() => {
      if (addedCount >= 100) {
        clearInterval(producerInterval);
        return;
      }

      const batchSize = Math.floor(Math.random() * 3) + 1;
      const batch = [];
      for (let i = 0; i < batchSize && addedCount < 100; i++) {
        addedCount++;
        batch.push({ prompt: `Item ${addedCount}` });
      }

      buffer.addPrompts(batch);

      // Clear at checkpoints
      if (addedCount >= clearCheckpoint && clearCheckpoint <= 90) {
        const cleared = buffer.clearBuffer();
        if (cleared.length > 0) {
          cleared.forEach(item => clearedValues.push(item.prompt));
          expectedCount -= cleared.length;
        }
        clearCheckpoint += 30;
      }
    }, Math.random() * 50);

    // Consumer
    const results: any[] = [];
    const consumerPromise = (async () => {
      for (let i = 0; i < 100; i++) {
        await delay(Math.random() * 40);
        const result = await iterator.next();
        if (!result.done && result.value) {
          results.push(result.value);

          if (results.length === expectedCount) {
            buffer.dispose();
          }
        }
      }
    })();

    await consumerPromise;
    clearInterval(producerInterval);

    const receivedSet = new Set(results.map(r => r.content));
    const clearedSet = new Set(clearedValues);

    // Verify no cleared values in output
    const clearedInOutput = clearedValues.filter(v =>
      receivedSet.has(v)
    );
    expect(clearedInOutput).toHaveLength(0);

    // Verify all non-cleared values received
    const expectedValues = [];
    for (let i = 1; i <= 100; i++) {
      if (!clearedSet.has(`Item ${i}`)) {
        expectedValues.push(`Item ${i}`);
      }
    }

    const missingValues = expectedValues.filter(v => !receivedSet.has(v));
    expect(missingValues).toHaveLength(0);

    // Verify FIFO ordering
    const receivedInOrder = results.map(r => r.content);
    for (let i = 1; i < receivedInOrder.length; i++) {
      const prev = parseInt(receivedInOrder[i - 1].split(' ')[1]);
      const curr = parseInt(receivedInOrder[i].split(' ')[1]);
      expect(curr).toBeGreaterThan(prev);
    }
  }, 30000);
});
```

---

### 2.5 Improve Assertion Specificity
**Priority:** P2 - HIGH
**Effort:** 2 days
**File:** Multiple files

#### Fixes to Apply

**Fix 1: Always-true assertion** (`PromptBuffer.integration.test.ts:220`)

```typescript
// BEFORE (always passes):
expect(results.length).toBeGreaterThanOrEqual(0);

// AFTER (meaningful assertion):
expect(results.length).toBeGreaterThan(0);
expect(results.length).toBeLessThan(5); // Some should be aborted
```

**Fix 2: Error metadata verification** (`PromptBuffer.test.ts`)

```typescript
// BEFORE:
expect(() => buffer.addPrompt({ prompt: '' }))
  .toThrow(PromptBufferValidationError);

// AFTER:
try {
  buffer.addPrompt({ prompt: '' });
  fail('Should have thrown');
} catch (error) {
  expect(error).toBeInstanceOf(PromptBufferValidationError);
  expect(error.errors).toContain('prompt must be non-empty string');
  expect(error.errors.length).toBeGreaterThan(0);
}
```

**Fix 3: Concurrent test verification** (`PromptBuffer.integration.test.ts:164-182`)

```typescript
// ADD after line 176:
const expectedOrder = items.map(item => item.id);
results.forEach((result, index) => {
  expect(result.content).toBe(items[index].prompt);
  expect(result.id).toBe(expectedOrder[index]);
});
```

---

## Phase 3: Medium Priority (Sprint 3 - 3-4 days)

### 3.1 Error Handling Edge Cases
**Priority:** P3 - MEDIUM
**Effort:** 1-2 days
**File:** `test/PromptBuffer.test.ts`

```typescript
describe('Error Handling Edge Cases', () => {
  it('should handle formatOutput throwing error', async () => {
    const throwingFormat = (content: string) => {
      throw new Error('Format failed');
    };

    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: throwingFormat,
      maxOutputLength: 100,
      maxBufferLength: 10
    });

    buffer.addPrompt({ prompt: 'Test' });
    const iterator = buffer[Symbol.asyncIterator]();

    await expect(iterator.next()).rejects.toThrow('Format failed');
    expect(buffer.getState()).toBe('terminated');
  });

  it('should handle formatOutput returning wrong type', async () => {
    const badFormat = (content: string) => {
      return null as any; // Wrong type
    };

    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: badFormat,
      maxOutputLength: 100,
      maxBufferLength: 10
    });

    buffer.addPrompt({ prompt: 'Test' });
    const iterator = buffer[Symbol.asyncIterator]();

    const result = await iterator.next();
    expect(result.value).toBeNull();
  });

  it('should verify atomic yield on onYield error', async () => {
    let shouldThrow = true;
    const throwingOnYield = (args: any) => {
      if (shouldThrow) {
        throw new Error('onYield failed');
      }
    };

    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 100,
      maxBufferLength: 10,
      onYield: throwingOnYield
    });

    buffer.addPrompt({ prompt: 'Test1' });
    buffer.addPrompt({ prompt: 'Test2' });

    const iterator = buffer[Symbol.asyncIterator]();

    // First yield should fail
    await expect(iterator.next()).rejects.toThrow('onYield failed');

    // Verify buffer unchanged (atomicity)
    expect(buffer.getBufferLength()).toBe(2);
    expect(buffer.getBufferContents()[0].prompt).toBe('Test1');

    // Allow next yield
    shouldThrow = false;

    // Should be able to continue
    const result = await iterator.next();
    expect(result.value.content).toBe('Test1');
    expect(buffer.getBufferLength()).toBe(1);
  });
});
```

---

### 3.2 Logger Call Verification
**Priority:** P3 - MEDIUM
**Effort:** 1 day
**File:** `test/PromptBuffer.test.ts`

```typescript
describe('Logger Integration', () => {
  it('should log WARNING when capacity exceeded', () => {
    const logCalls: any[] = [];
    const logger = {
      debug: (msg: string) => logCalls.push({ level: 'debug', msg }),
      info: (msg: string) => logCalls.push({ level: 'info', msg }),
      warn: (msg: string) => logCalls.push({ level: 'warn', msg }),
      error: (msg: string) => logCalls.push({ level: 'error', msg })
    };

    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => content,
      maxOutputLength: 100,
      maxBufferLength: 1,
      logger
    });

    buffer.addPrompt({ prompt: 'First' });

    try {
      buffer.addPrompt({ prompt: 'Second' });
    } catch (error) {
      // Expected
    }

    const warnCalls = logCalls.filter(c => c.level === 'warn');
    expect(warnCalls.length).toBeGreaterThan(0);
    expect(warnCalls[0].msg).toMatch(/capacity/i);
  });

  it('should log ERROR when terminated with error', async () => {
    const logCalls: any[] = [];
    const logger = {
      debug: (msg: string) => logCalls.push({ level: 'debug', msg }),
      info: (msg: string) => logCalls.push({ level: 'info', msg }),
      warn: (msg: string) => logCalls.push({ level: 'warn', msg }),
      error: (msg: string) => logCalls.push({ level: 'error', msg })
    };

    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => content,
      maxOutputLength: 100,
      maxBufferLength: 10,
      logger
    });

    const iterator = buffer[Symbol.asyncIterator]();
    await expect(iterator.throw(new Error('TEST'))).rejects.toThrow();

    const errorCalls = logCalls.filter(c => c.level === 'error');
    expect(errorCalls.length).toBeGreaterThan(0);
  });

  it('should log DEBUG for state transitions', async () => {
    const logCalls: any[] = [];
    const logger = {
      debug: (msg: string) => logCalls.push({ level: 'debug', msg }),
      info: (msg: string) => logCalls.push({ level: 'info', msg }),
      warn: (msg: string) => logCalls.push({ level: 'warn', msg }),
      error: (msg: string) => logCalls.push({ level: 'error', msg })
    };

    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => content,
      maxOutputLength: 100,
      maxBufferLength: 10,
      logger
    });

    buffer.addPrompt({ prompt: 'Test' });
    const iterator = buffer[Symbol.asyncIterator]();
    await buffer.dispose();

    const debugCalls = logCalls.filter(c => c.level === 'debug');
    expect(debugCalls.length).toBeGreaterThan(0);

    // Verify state transition logging
    const stateMessages = debugCalls.filter(c =>
      c.msg.includes('active') ||
      c.msg.includes('aborted') ||
      c.msg.includes('terminated')
    );
    expect(stateMessages.length).toBeGreaterThan(0);
  });
});
```

---

### 3.3 Multiple Interrupt/Recovery Cycles
**Priority:** P3 - MEDIUM
**Effort:** 0.5 days
**File:** `test/PromptBuffer.integration.test.ts`

```typescript
describe('Multiple Interrupt/Recovery Cycles', () => {
  it('should support multiple yield → restore → yield cycles', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 20
    });

    const iterator = buffer[Symbol.asyncIterator]();

    // Cycle 1: Yield → Interrupt → Restore
    buffer.addPrompts([{ prompt: 'Item 1' }, { prompt: 'Item 2' }]);

    const result1 = await iterator.next();
    expect(result1.value.content).toBe('Item 1');

    // Interrupt and restore
    const restored1 = buffer.restoreLastYield();
    expect(restored1).toBe(true);
    expect(buffer.getBufferLength()).toBe(2);

    // Cycle 2: Yield → Interrupt → Restore
    const result2 = await iterator.next();
    expect(result2.value.content).toBe('Item 1'); // Restored item

    const restored2 = buffer.restoreLastYield();
    expect(restored2).toBe(true);
    expect(buffer.getBufferLength()).toBe(2);

    // Cycle 3: Yield → Continue
    const result3 = await iterator.next();
    expect(result3.value.content).toBe('Item 1');

    const result4 = await iterator.next();
    expect(result4.value.content).toBe('Item 2');

    // Verify cache persistence across yields
    const restored3 = buffer.restoreLastYield();
    expect(restored3).toBe(true);
    expect(buffer.getBufferContents()[0].prompt).toBe('Item 2');
  });

  it('should handle restore after capacity error', () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: (content: string) => ({ content }),
      maxOutputLength: 1000,
      maxBufferLength: 2
    });

    buffer.addPrompts([{ prompt: 'Item 1' }, { prompt: 'Item 2' }]);

    // Attempt to restore when buffer is full
    const restored = buffer.restoreLastYield();

    // Should either throw or return false
    expect(restored).toBe(false);
  });
});
```

---

## Phase 4: Continuous Improvements

### 4.1 Test Data Uniqueness
**Effort:** Ongoing
**Apply to:** All test files

```typescript
// BEFORE:
buffer.addPrompt({ prompt: 'Test prompt' });
buffer.addPrompt({ prompt: 'Hello world' });

// AFTER:
buffer.addPrompt({
  prompt: 'TC-FIFO-001: First prompt',
  id: 'tc-fifo-001'
});
buffer.addPrompt({
  prompt: 'TC-FIFO-002: Second prompt',
  id: 'tc-fifo-002'
});
```

---

### 4.2 Add Comprehensive Logging
**Effort:** 1 day
**Apply to:** Concurrency tests

```typescript
// Add to concurrency tests
const startTime = Date.now();

function log(message: string) {
  const elapsed = Date.now() - startTime;
  console.log(`[T+${elapsed}ms] ${message}`);
}

// Use in tests
log('[Producer] Adding batch of 3 items');
log('[Consumer] Received item 1');
log('[Test] Max consumer ahead: 5');
```

---

### 4.3 Document Test Helpers
**Effort:** 0.5 days
**File:** `test/helpers.ts`

```typescript
/**
 * Consumes an async iterator until maxItems received or iterator completes.
 *
 * @param iterator - The async iterator to consume
 * @param maxItems - Maximum number of items to consume
 * @returns Array of values received before completion or maxItems
 *
 * Used to test: Iterator consumption patterns, partial consumption, early termination
 *
 * @example
 * const results = await consumeIterator(buffer[Symbol.asyncIterator](), 5);
 * expect(results).toHaveLength(5);
 */
export async function consumeIterator<T>(
  iterator: AsyncIterator<T>,
  maxItems: number = Infinity
): Promise<T[]> {
  // ... implementation
}
```

---

## Implementation Checklist

### Sprint 1 (Priority 1 - Critical)
- [ ] Create `test/PromptBuffer.real-sdk-integration.test.ts`
  - [ ] Basic SDK consumption tests
  - [ ] SDK error scenario tests
  - [ ] AbortSignal integration tests
  - [ ] Set up CI/CD API key management
- [ ] Create `test/PromptBuffer.concurrency.test.ts`
  - [ ] FIFO bidirectional blocking test (Test 7)
- [ ] Add output limit tests to `test/PromptBuffer.test.ts`
  - [ ] Serial mode output limits
  - [ ] Batch mode calculation verification
  - [ ] Boundary condition tests
  - [ ] Unicode separator tests

### Sprint 2 (Priority 2 - High)
- [ ] Add to `test/PromptBuffer.concurrency.test.ts`
  - [ ] Pending call resolution timing (Test 8)
  - [ ] Buffer clearing concurrency (Test 9)
- [ ] Add to `test/PromptBuffer.integration.test.ts`
  - [ ] Pause/restart patterns (Tests 2 & 5)
  - [ ] Subsequent calls after termination (Tests 3 & 6)
  - [ ] Multiple interrupt/recovery cycles
- [ ] Fix assertion specificity issues
  - [ ] Fix always-true assertion
  - [ ] Add error metadata verification
  - [ ] Add content verification to concurrent tests

### Sprint 3 (Priority 3 - Medium)
- [ ] Add error handling edge cases
  - [ ] formatOutput throwing
  - [ ] Atomic yield verification
- [ ] Add logger call verification tests
- [ ] Add resource cleanup verification tests

### Ongoing (Priority 4 - Low)
- [ ] Improve test data uniqueness
- [ ] Add comprehensive logging
- [ ] Document all test helpers
- [ ] Add performance benchmarks

---

## Success Metrics

### Current State
- **Requirements Coverage:** ~65%
- **Test Quality Score:** 7.3/10
- **Risk Level:** MEDIUM-HIGH
- **Total Test Cases:** ~90

### Target State (After Phase 1-2)
- **Requirements Coverage:** >90%
- **Test Quality Score:** >8.5/10
- **Risk Level:** LOW
- **Total Test Cases:** ~150+

### Measurement Plan
1. **Coverage Tracking**
   - Maintain requirements coverage matrix
   - Track reference pattern implementation (9 patterns)
   - Monitor code coverage percentage

2. **Quality Metrics**
   - Test execution time
   - Flaky test rate (target: <1%)
   - Average assertions per test (target: >3)

3. **Production Readiness**
   - All P1 tests passing
   - Real SDK integration verified
   - No critical gaps remaining

---

## Risk Mitigation

### High-Risk Areas
1. **Real SDK Integration**
   - Risk: API costs during testing
   - Mitigation: Use small max_tokens, implement rate limiting, budget tracking

2. **Concurrency Tests**
   - Risk: Flaky timing-dependent tests
   - Mitigation: Use deterministic coordination where possible, generous timeouts, retry logic

3. **Breaking Changes**
   - Risk: Tests reveal implementation bugs
   - Mitigation: Incremental rollout, feature flags for fixes

---

## Conclusion

This improvement plan provides a comprehensive roadmap to achieve production-ready test coverage for PromptBuffer. By systematically implementing the reference test patterns and addressing identified gaps, we will:

1. ✅ Eliminate critical SDK integration risk
2. ✅ Ensure FIFO ordering under concurrent load
3. ✅ Validate all limit enforcement logic
4. ✅ Verify edge cases and error handling
5. ✅ Achieve >90% requirements coverage

**Next Steps:**
1. Review and approve this plan with the team
2. Set up API key infrastructure for real SDK tests
3. Begin Sprint 1 implementation
4. Track progress against success metrics

**Estimated Timeline:** 3 sprints (10-12 days focused effort)
**Expected Outcome:** Production-ready test suite with LOW risk level
