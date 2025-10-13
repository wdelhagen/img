/**
 * Mode-specific tests for PromptBuffer (batch vs serial)
 * Tests mode-specific behavior, output limits, and processing
 */

import { PromptBuffer } from '../src/PromptBuffer';
import {
  PromptBufferOutputLimitError,
  PromptBufferValidationError
} from '../src/errors';
import { createOnYieldSpy, mockFormatOutput, consumeIterator } from './test-utils';

describe('PromptBuffer Serial Mode', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 50,
      maxBufferLength: 10
    });
  });

  it('should yield one prompt at a time', async () => {
    buffer.addPrompt({ prompt: 'First prompt' });
    buffer.addPrompt({ prompt: 'Second prompt' });
    buffer.addPrompt({ prompt: 'Third prompt' });

    const iterator = buffer[Symbol.asyncIterator]();

    const result1 = await iterator.next();
    expect(result1.value).toEqual({ type: 'user', content: 'First prompt' });
    expect(buffer.getBufferLength()).toBe(2);

    const result2 = await iterator.next();
    expect(result2.value).toEqual({ type: 'user', content: 'Second prompt' });
    expect(buffer.getBufferLength()).toBe(1);

    const result3 = await iterator.next();
    expect(result3.value).toEqual({ type: 'user', content: 'Third prompt' });
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should maintain FIFO order across multiple yields', async () => {
    const prompts = ['First', 'Second', 'Third', 'Fourth'];
    prompts.forEach((prompt, i) => {
      buffer.addPrompt({ prompt, id: `id${i}` });
    });

    const iterator = buffer[Symbol.asyncIterator]();
    const results = await consumeIterator(iterator, undefined, 4);

    expect(results).toHaveLength(4);
    results.forEach((result, i) => {
      expect(result.content).toBe(prompts[i]);
    });
  });

  it('should validate individual prompt length on add', () => {
    const longPrompt = 'x'.repeat(51); // Exceeds maxOutputLength of 50

    expect(() => buffer.addPrompt({ prompt: longPrompt }))
      .toThrow(PromptBufferOutputLimitError);
  });

  it('should validate each prompt in batch add', () => {
    const items = [
      { prompt: 'Short prompt' },
      { prompt: 'x'.repeat(51) }, // Too long
      { prompt: 'Another short prompt' }
    ];

    expect(() => buffer.addPrompts(items))
      .toThrow(PromptBufferOutputLimitError);

    // Buffer should remain empty
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should call onYield with single item array', async () => {
    const { spy: onYieldSpy } = createOnYieldSpy<any>();

    const bufferWithCallback = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10,
      onYield: onYieldSpy
    });

    bufferWithCallback.addPrompt({ prompt: 'Test prompt', id: 'test1' });
    const iterator = bufferWithCallback[Symbol.asyncIterator]();

    await iterator.next();

    expect(onYieldSpy).toHaveBeenCalledWith({
      output: { type: 'user', content: 'Test prompt' },
      items: [{ prompt: 'Test prompt', id: 'test1' }]
    });
  });

  it('should restore single prompt correctly', async () => {
    buffer.addPrompt({ prompt: 'Restore me', id: 'restore1' });
    const iterator = buffer[Symbol.asyncIterator]();

    // Yield the prompt
    await iterator.next();
    expect(buffer.getBufferLength()).toBe(0);

    // Restore
    expect(buffer.restoreLastYield()).toBe(true);
    expect(buffer.getBufferLength()).toBe(1);
    expect(buffer.getBufferContents()[0]).toEqual({ prompt: 'Restore me', id: 'restore1' });
  });
});

describe('PromptBuffer Batch Mode', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'batch',
      separator: '\n---\n',
      formatOutput: mockFormatOutput,
      maxOutputLength: 200,
      maxBufferLength: 10
    });
  });

  it('should concatenate all buffered prompts with separator', async () => {
    buffer.addPrompt({ prompt: 'First prompt' });
    buffer.addPrompt({ prompt: 'Second prompt' });
    buffer.addPrompt({ prompt: 'Third prompt' });

    const iterator = buffer[Symbol.asyncIterator]();
    const result = await iterator.next();

    const expectedContent = 'First prompt\n---\nSecond prompt\n---\nThird prompt';
    expect(result.value).toEqual({ type: 'user', content: expectedContent });
    expect(buffer.getBufferLength()).toBe(0); // All items consumed
  });

  it('should handle single prompt without separator', async () => {
    buffer.addPrompt({ prompt: 'Only prompt' });

    const iterator = buffer[Symbol.asyncIterator]();
    const result = await iterator.next();

    expect(result.value).toEqual({ type: 'user', content: 'Only prompt' });
  });

  it('should handle empty buffer', async () => {
    const iterator = buffer[Symbol.asyncIterator]();

    // Add empty prompt to trigger yield
    buffer.addPrompt({ prompt: 'Test' });

    const result = await iterator.next();
    expect(result.value).toEqual({ type: 'user', content: 'Test' });
  });

  it('should validate total concatenated length on add', () => {
    // Add prompts that approach limit
    buffer.addPrompt({ prompt: 'x'.repeat(80) }); // 80 chars
    buffer.addPrompt({ prompt: 'y'.repeat(80) }); // 80 chars
    // Current: 80 + separator (5) + 80 = 165 chars

    // Try to add one more that would exceed limit (200)
    const additionalPrompt = 'z'.repeat(50); // Would make total: 165 + 5 + 50 = 220
    expect(() => buffer.addPrompt({ prompt: additionalPrompt }))
      .toThrow(PromptBufferOutputLimitError);
  });

  it('should validate batch add total length', () => {
    const items = [
      { prompt: 'a'.repeat(70) },
      { prompt: 'b'.repeat(70) },
      { prompt: 'c'.repeat(70) }
    ];
    // Total: 70 + 5 + 70 + 5 + 70 = 220, exceeds 200

    expect(() => buffer.addPrompts(items))
      .toThrow(PromptBufferOutputLimitError);

    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should calculate length correctly with existing buffer', () => {
    buffer.addPrompt({ prompt: 'x'.repeat(50) }); // 50 chars

    const items = [
      { prompt: 'y'.repeat(60) },
      { prompt: 'z'.repeat(60) }
    ];
    // Total would be: 50 + 5 + 60 + 5 + 60 = 180 (under 200)

    expect(() => buffer.addPrompts(items)).not.toThrow();
    expect(buffer.getBufferLength()).toBe(3);
  });

  it('should call onYield with all items array', async () => {
    const { spy: onYieldSpy } = createOnYieldSpy<any>();

    const bufferWithCallback = new PromptBuffer({
      mode: 'batch',
      separator: ' | ',
      formatOutput: mockFormatOutput,
      maxOutputLength: 200,
      maxBufferLength: 10,
      onYield: onYieldSpy
    });

    const items = [
      { prompt: 'First', id: 'id1' },
      { prompt: 'Second', id: 'id2' },
      { prompt: 'Third', id: 'id3' }
    ];

    items.forEach(item => bufferWithCallback.addPrompt(item));

    const iterator = bufferWithCallback[Symbol.asyncIterator]();
    await iterator.next();

    expect(onYieldSpy).toHaveBeenCalledWith({
      output: { type: 'user', content: 'First | Second | Third' },
      items
    });
  });

  it('should restore all batch items correctly', async () => {
    const items = [
      { prompt: 'First batch item', id: 'batch1' },
      { prompt: 'Second batch item', id: 'batch2' },
      { prompt: 'Third batch item', id: 'batch3' }
    ];

    items.forEach(item => buffer.addPrompt(item));

    const iterator = buffer[Symbol.asyncIterator]();

    // Yield the batch
    await iterator.next();
    expect(buffer.getBufferLength()).toBe(0);

    // Restore all items
    expect(buffer.restoreLastYield()).toBe(true);
    expect(buffer.getBufferLength()).toBe(3);

    const restoredItems = buffer.getBufferContents();
    expect(restoredItems).toEqual(items);
  });

  it('should maintain order when restoring to front of buffer', async () => {
    // Add initial items
    const batchItems = [
      { prompt: 'Batch 1', id: 'b1' },
      { prompt: 'Batch 2', id: 'b2' }
    ];

    batchItems.forEach(item => buffer.addPrompt(item));

    const iterator = buffer[Symbol.asyncIterator]();

    // Yield batch
    await iterator.next();

    // Add new items
    buffer.addPrompt({ prompt: 'New item', id: 'new1' });

    // Restore batch - should go to front
    expect(buffer.restoreLastYield()).toBe(true);

    const contents = buffer.getBufferContents();
    expect(contents).toHaveLength(3);
    expect(contents[0].id).toBe('b1'); // Restored batch items first
    expect(contents[1].id).toBe('b2');
    expect(contents[2].id).toBe('new1'); // New item last
  });

  it('should validate separator in constructor', () => {
    expect(() => new PromptBuffer({
      mode: 'batch',
      separator: '',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    })).toThrow(PromptBufferValidationError);

    expect(() => new PromptBuffer({
      mode: 'batch',
      separator: 'x'.repeat(101), // Exceeds maxOutputLength
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    })).toThrow(PromptBufferValidationError);
  });

  it('should allow whitespace-only separator', () => {
    expect(() => new PromptBuffer({
      mode: 'batch',
      separator: '   \n\t  ',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    })).not.toThrow();
  });
});

describe('PromptBuffer Mode Comparison', () => {
  it('should produce different output for same inputs', async () => {
    const items = [
      { prompt: 'First' },
      { prompt: 'Second' },
      { prompt: 'Third' }
    ];

    // Serial mode
    const serialBuffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    });

    items.forEach(item => serialBuffer.addPrompt(item));
    const serialIterator = serialBuffer[Symbol.asyncIterator]();
    const serialResults = await consumeIterator(serialIterator, undefined, 3);

    // Batch mode
    const batchBuffer = new PromptBuffer({
      mode: 'batch',
      separator: ' | ',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    });

    items.forEach(item => batchBuffer.addPrompt(item));
    const batchIterator = batchBuffer[Symbol.asyncIterator]();
    const batchResults = await consumeIterator(batchIterator, undefined, 1);

    // Serial: 3 separate outputs
    expect(serialResults).toHaveLength(3);
    expect(serialResults[0].content).toBe('First');
    expect(serialResults[1].content).toBe('Second');
    expect(serialResults[2].content).toBe('Third');

    // Batch: 1 concatenated output
    expect(batchResults).toHaveLength(1);
    expect(batchResults[0].content).toBe('First | Second | Third');
  });

  it('should have different yield recovery behavior', async () => {
    const items = [
      { prompt: 'Item 1', id: 'id1' },
      { prompt: 'Item 2', id: 'id2' }
    ];

    // Serial mode - restores single item
    const serialBuffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    });

    items.forEach(item => serialBuffer.addPrompt(item));
    const serialIterator = serialBuffer[Symbol.asyncIterator]();

    await serialIterator.next(); // Yield first item
    expect(serialBuffer.restoreLastYield()).toBe(true);
    expect(serialBuffer.getBufferLength()).toBe(2); // Restored 1 + remaining 1

    // Batch mode - restores all items
    const batchBuffer = new PromptBuffer({
      mode: 'batch',
      separator: ' | ',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    });

    items.forEach(item => batchBuffer.addPrompt(item));
    const batchIterator = batchBuffer[Symbol.asyncIterator]();

    await batchIterator.next(); // Yield all items
    expect(batchBuffer.getBufferLength()).toBe(0);
    expect(batchBuffer.restoreLastYield()).toBe(true);
    expect(batchBuffer.getBufferLength()).toBe(2); // Restored both items
  });
});