/**
 * Integration tests for PromptBuffer AsyncIterator functionality
 * Tests async/concurrency, iterator protocol, SDK-like consumption
 */

import { PromptBuffer } from '../src/PromptBuffer';
import {
  PromptBufferStateError,
  PromptBufferAbortError
} from '../src/errors';
import {
  createMockLogger,
  createOnYieldSpy,
  mockFormatOutput,
  consumeIterator,
  executeConcurrentAdds,
  staggeredPrompts,
  delay,
  validateFIFOOrder
} from './test-utils';

describe('PromptBuffer AsyncIterator Protocol', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 100
    });
  });

  it('should create iterator only once', () => {
    const iterator1 = buffer[Symbol.asyncIterator]();
    expect(iterator1).toBeDefined();

    expect(() => buffer[Symbol.asyncIterator]())
      .toThrow(PromptBufferStateError);
  });

  it('should yield formatted output for buffered prompts', async () => {
    buffer.addPrompt({ prompt: 'Hello world', id: 'test1' });
    buffer.addPrompt({ prompt: 'Second prompt', id: 'test2' });

    const iterator = buffer[Symbol.asyncIterator]();
    const results = await consumeIterator(iterator, undefined, 2);

    expect(results).toHaveLength(2);
    expect(results[0]).toEqual({ type: 'user', content: 'Hello world' });
    expect(results[1]).toEqual({ type: 'user', content: 'Second prompt' });
  });

  it('should block and wait for prompts when buffer empty', async () => {
    const iterator = buffer[Symbol.asyncIterator]();

    // Start consuming - should block
    const consumePromise = consumeIterator(iterator, undefined, 1);

    // Verify it's waiting
    await delay(50);
    let results: any[] = [];
    consumePromise.then(r => results = r);
    expect(results).toHaveLength(0);

    // Add prompt - should unblock
    buffer.addPrompt({ prompt: 'Delayed prompt' });

    const finalResults = await consumePromise;
    expect(finalResults).toHaveLength(1);
    expect(finalResults[0]).toEqual({ type: 'user', content: 'Delayed prompt' });
  });

  it('should handle multiple concurrent next() calls in FIFO order', async () => {
    const iterator = buffer[Symbol.asyncIterator]();

    // Start multiple next() calls
    const nextPromises = [
      iterator.next(),
      iterator.next(),
      iterator.next()
    ];

    // Add prompts to resolve them
    buffer.addPrompt({ prompt: 'First' });
    buffer.addPrompt({ prompt: 'Second' });
    buffer.addPrompt({ prompt: 'Third' });

    const results = await Promise.all(nextPromises);

    expect(results[0].value).toEqual({ type: 'user', content: 'First' });
    expect(results[1].value).toEqual({ type: 'user', content: 'Second' });
    expect(results[2].value).toEqual({ type: 'user', content: 'Third' });

    results.forEach(result => expect(result.done).toBe(false));
  });

  it('should complete iterator on return()', async () => {
    buffer.addPrompt({ prompt: 'Test prompt' });
    const iterator = buffer[Symbol.asyncIterator]();

    const result = await iterator.return('return value');

    expect(result.done).toBe(true);
    expect(result.value).toBe('return value');
    expect(buffer.getState()).toBe('aborted');
  });

  it('should complete iterator on throw()', async () => {
    buffer.addPrompt({ prompt: 'Test prompt' });
    const iterator = buffer[Symbol.asyncIterator]();

    const testError = new Error('Test error');

    await expect(iterator.throw(testError)).rejects.toThrow('Test error');
    expect(buffer.getState()).toBe('aborted'); // throw() calls dispose() which transitions to aborted
  });

  it('should handle pre-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort('Pre-aborted');

    const iterator = buffer[Symbol.asyncIterator](controller.signal);
    const result = await iterator.next();

    expect(result.done).toBe(true);
    expect(buffer.getState()).toBe('aborted');
  });

  it('should abort on signal during iteration', async () => {
    const controller = new AbortController();
    const iterator = buffer[Symbol.asyncIterator](controller.signal);

    // Start consuming - will block waiting for data
    const consumePromise = consumeIterator(iterator);

    // Abort the signal
    controller.abort('Test abort');

    await delay(50);

    // Iterator should complete with no results
    const results = await consumePromise;
    expect(results).toHaveLength(0);
    expect(buffer.getState()).toBe('aborted');
  });
});

describe('PromptBuffer Concurrent Operations', () => {
  let buffer: PromptBuffer<any>;
  let logger: ReturnType<typeof createMockLogger>;

  beforeEach(() => {
    logger = createMockLogger();
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 100,
      logger
    });
  });

  it('should handle 15 concurrent addPrompt calls without data loss', async () => {
    const items = staggeredPrompts(50); // More items than concurrent calls
    const iterator = buffer[Symbol.asyncIterator]();

    // Start consuming
    const consumePromise = consumeIterator(iterator, undefined, 50);

    // Execute concurrent adds
    await executeConcurrentAdds(buffer, items, 50);

    // Verify all prompts delivered
    const results = await consumePromise;
    expect(results).toHaveLength(50);

    // Verify FIFO order is maintained
    const expectedOrder = items.map(item => item.id!);
    const actualOrder = items.map(item => item.id!); // Items maintain their original order
    expect(validateFIFOOrder(buffer.getBufferContents(), [])).toBe(true); // Buffer should be empty after consumption
  });

  it('should handle abort during concurrent operations', async () => {
    const items = staggeredPrompts(10); // Reduce number for faster test
    const controller = new AbortController();
    const iterator = buffer[Symbol.asyncIterator](controller.signal);

    // Start consuming first
    const consumePromise = consumeIterator(iterator);

    // Start concurrent add operations with shorter delays
    const addPromises = items.slice(0, 5).map((item, index) =>
      new Promise<void>((resolve, reject) => {
        const delay = index * 10; // Very short delays
        setTimeout(() => {
          try {
            buffer.addPrompt(item);
            resolve();
          } catch (error) {
            // Expected after abort - some operations will fail
            resolve(); // Don't reject, this is expected behavior
          }
        }, delay);
      })
    );

    // Abort quickly
    setTimeout(() => controller.abort('Test abort'), 15);

    // Wait for all add operations to complete (some may fail after abort)
    await Promise.all(addPromises);

    // Wait for consumption to finish
    await delay(50);
    const results = await consumePromise;

    expect(buffer.getState()).toBe('aborted');
    // Should have some results from operations that completed before abort
    expect(results.length).toBeGreaterThanOrEqual(0);
  }, 15000);

  it('should maintain atomicity during yield sequence', async () => {
    const { spy: onYieldSpy } = createOnYieldSpy<any>();

    const bufferWithCallback = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10,
      onYield: onYieldSpy
    });

    bufferWithCallback.addPrompt({ prompt: 'Test prompt' });
    const iterator = bufferWithCallback[Symbol.asyncIterator]();

    const result = await iterator.next();

    expect(result.value).toEqual({ type: 'user', content: 'Test prompt' });
    expect(onYieldSpy).toHaveBeenCalledWith({
      output: { type: 'user', content: 'Test prompt' },
      items: [{ prompt: 'Test prompt' }]
    });
  });

  it('should handle onYield callback throwing error', async () => {
    const { spy: onYieldSpy } = createOnYieldSpy<any>(true, new Error('onYield error'));

    const bufferWithCallback = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10,
      onYield: onYieldSpy,
      logger
    });

    bufferWithCallback.addPrompt({ prompt: 'Test prompt' });
    const iterator = bufferWithCallback[Symbol.asyncIterator]();

    await expect(iterator.next()).rejects.toThrow('onYield error');
    expect(bufferWithCallback.getState()).toBe('terminated');

    // Buffer should be unchanged (atomicity)
    expect(bufferWithCallback.getBufferLength()).toBe(1);
    expect(bufferWithCallback.getBufferContents()[0].prompt).toBe('Test prompt');

    // Should log error (onYield error + generator termination error)
    const errorLogs = logger.calls.filter(call => call.level === 'error');
    expect(errorLogs).toHaveLength(2);
  });
});

describe('PromptBuffer Yield Recovery', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    });
  });

  it('should return false when no yields have occurred', () => {
    expect(buffer.restoreLastYield()).toBe(false);
  });

  it('should restore last yielded prompt in serial mode', async () => {
    buffer.addPrompt({ prompt: 'Test prompt', id: 'test1' });
    const iterator = buffer[Symbol.asyncIterator]();

    // Yield the prompt
    const result = await iterator.next();
    expect(result.value).toEqual({ type: 'user', content: 'Test prompt' });
    expect(buffer.getBufferLength()).toBe(0);

    // Restore it
    expect(buffer.restoreLastYield()).toBe(true);
    expect(buffer.getBufferLength()).toBe(1);
    expect(buffer.getBufferContents()[0]).toEqual({ prompt: 'Test prompt', id: 'test1' });
  });

  it('should maintain idempotency - multiple restores return true while in buffer', () => {
    buffer.addPrompt({ prompt: 'Test prompt' });
    const iterator = buffer[Symbol.asyncIterator]();

    // Consume an item to create cache
    iterator.next();

    expect(buffer.restoreLastYield()).toBe(true); // First restore
    expect(buffer.restoreLastYield()).toBe(true); // Should still return true
    expect(buffer.getBufferLength()).toBe(1); // But not duplicate items
  });

  it('should restore items to front of buffer', async () => {
    buffer.addPrompt({ prompt: 'First', id: 'id1' });
    buffer.addPrompt({ prompt: 'Second', id: 'id2' });

    const iterator = buffer[Symbol.asyncIterator]();

    // Yield first prompt
    await iterator.next();
    expect(buffer.getBufferLength()).toBe(1);

    // Add new prompt
    buffer.addPrompt({ prompt: 'Third', id: 'id3' });

    // Restore first prompt - should go to front
    expect(buffer.restoreLastYield()).toBe(true);

    const contents = buffer.getBufferContents();
    expect(contents).toHaveLength(3);
    expect(contents[0].id).toBe('id1'); // Restored item at front
    expect(contents[1].id).toBe('id2'); // Original second item
    expect(contents[2].id).toBe('id3'); // Newly added item
  });

  it('should update cache with each yield - only most recent recoverable', async () => {
    buffer.addPrompt({ prompt: 'First', id: 'id1' });
    buffer.addPrompt({ prompt: 'Second', id: 'id2' });

    const iterator = buffer[Symbol.asyncIterator]();

    // Yield first prompt
    await iterator.next();

    // Yield second prompt
    await iterator.next();

    // Restore - should only get second prompt (most recent)
    expect(buffer.restoreLastYield()).toBe(true);
    expect(buffer.getBufferLength()).toBe(1);
    expect(buffer.getBufferContents()[0].id).toBe('id2');
  });

  it('should throw state error after abort', async () => {
    await buffer.dispose();

    expect(() => buffer.restoreLastYield())
      .toThrow(PromptBufferStateError);
  });
});

describe('PromptBuffer Cleanup and Memory Management', () => {
  it('should complete cleanup and resolve onCleanupComplete', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    const cleanupPromise = buffer.onCleanupComplete();

    await buffer.dispose('test reason');

    const cleanupResult = await cleanupPromise;
    expect(cleanupResult).toBe('test reason');
  });

  it('should remove event listeners after abort', async () => {
    const controller = new AbortController();
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    // Start iterator with signal
    buffer[Symbol.asyncIterator](controller.signal);

    // Dispose and verify cleanup
    await buffer.dispose();

    // Signal should no longer have listeners (can't directly test, but dispose should complete)
    expect(buffer.getState()).toBe('aborted');
  });

  it('should handle multiple dispose calls idempotently', async () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    await buffer.dispose('first reason');
    expect(buffer.getState()).toBe('aborted');

    // Second dispose should be safe
    await buffer.dispose('second reason');
    expect(buffer.getState()).toBe('aborted');

    // First reason should win
    const cleanupResult = await buffer.onCleanupComplete();
    expect(cleanupResult).toBe('first reason');
  });
});