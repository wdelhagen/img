/**
 * Unit tests for PromptBuffer class
 * Tests individual methods, state transitions, error conditions
 */

import { PromptBuffer } from '../src/PromptBuffer';
import {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferOutputLimitError,
  PromptBufferStateError,
  PromptBufferAbortError
} from '../src/errors';
import { createMockLogger, createOnYieldSpy, mockFormatOutput } from './test-utils';

describe('PromptBuffer Constructor', () => {
  it('should create valid serial config', () => {
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    expect(buffer.getState()).toBe('active');
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should create valid batch config', () => {
    const buffer = new PromptBuffer({
      mode: 'batch',
      separator: '\n',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    expect(buffer.getState()).toBe('active');
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should throw validation error for missing formatOutput', () => {
    expect(() => new PromptBuffer({
      mode: 'serial',
      formatOutput: undefined as any,
      maxOutputLength: 1000,
      maxBufferLength: 10
    })).toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for invalid maxOutputLength', () => {
    expect(() => new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 0,
      maxBufferLength: 10
    })).toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for invalid maxBufferLength', () => {
    expect(() => new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: -1
    })).toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for empty separator in batch mode', () => {
    expect(() => new PromptBuffer({
      mode: 'batch',
      separator: '',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10
    })).toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for separator exceeding maxOutputLength', () => {
    expect(() => new PromptBuffer({
      mode: 'batch',
      separator: 'very long separator',
      formatOutput: mockFormatOutput,
      maxOutputLength: 5,
      maxBufferLength: 10
    })).toThrow(PromptBufferValidationError);
  });

  it('should collect multiple validation errors', () => {
    try {
      new PromptBuffer({
        mode: 'batch',
        separator: '',
        formatOutput: undefined as any,
        maxOutputLength: 0,
        maxBufferLength: -1
      });
      fail('Should have thrown validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(PromptBufferValidationError);
      const validationError = error as PromptBufferValidationError;
      expect(validationError.errors).toHaveLength(4);
      expect(validationError.errors).toContain('formatOutput must be function');
      expect(validationError.errors).toContain('maxOutputLength must be positive number');
      expect(validationError.errors).toContain('maxBufferLength must be positive number');
      expect(validationError.errors).toContain('separator must be non-empty string');
    }
  });

  it('should accept valid logger', () => {
    const logger = createMockLogger();
    const buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10,
      logger
    });

    expect(buffer.getState()).toBe('active');
  });

  it('should throw validation error for invalid logger', () => {
    expect(() => new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 1000,
      maxBufferLength: 10,
      logger: { debug: 'not a function' } as any
    })).toThrow(PromptBufferValidationError);
  });
});

describe('PromptBuffer addPrompt', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 5
    });
  });

  it('should add valid prompt', () => {
    buffer.addPrompt({ prompt: 'Hello world' });
    expect(buffer.getBufferLength()).toBe(1);
    expect(buffer.getBufferContents()).toEqual([{ prompt: 'Hello world' }]);
  });

  it('should add prompt with id', () => {
    buffer.addPrompt({ prompt: 'Hello world', id: 'test-id' });
    expect(buffer.getBufferLength()).toBe(1);
    expect(buffer.getBufferContents()).toEqual([{ prompt: 'Hello world', id: 'test-id' }]);
  });

  it('should throw validation error for empty prompt', () => {
    expect(() => buffer.addPrompt({ prompt: '' }))
      .toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for whitespace-only prompt', () => {
    expect(() => buffer.addPrompt({ prompt: '   \n\t  ' }))
      .toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for non-string prompt', () => {
    expect(() => buffer.addPrompt({ prompt: 123 as any }))
      .toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for empty id', () => {
    expect(() => buffer.addPrompt({ prompt: 'Hello', id: '' }))
      .toThrow(PromptBufferValidationError);
  });

  it('should throw validation error for non-string id', () => {
    expect(() => buffer.addPrompt({ prompt: 'Hello', id: 123 as any }))
      .toThrow(PromptBufferValidationError);
  });

  it('should throw capacity error when buffer full', () => {
    // Fill buffer to capacity
    for (let i = 0; i < 5; i++) {
      buffer.addPrompt({ prompt: `Prompt ${i}` });
    }

    // Try to add one more
    expect(() => buffer.addPrompt({ prompt: 'Overflow' }))
      .toThrow(PromptBufferCapacityError);
  });

  it('should throw state error after abort', async () => {
    await buffer.dispose();
    expect(() => buffer.addPrompt({ prompt: 'Hello' }))
      .toThrow(PromptBufferStateError);
  });
});

describe('PromptBuffer addPrompts', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 5
    });
  });

  it('should add multiple valid prompts', () => {
    const items = [
      { prompt: 'First prompt', id: 'id1' },
      { prompt: 'Second prompt', id: 'id2' }
    ];

    buffer.addPrompts(items);
    expect(buffer.getBufferLength()).toBe(2);
    expect(buffer.getBufferContents()).toEqual(items);
  });

  it('should throw validation error for empty array', () => {
    expect(() => buffer.addPrompts([]))
      .toThrow(PromptBufferValidationError);
  });

  it('should validate all items before adding any (atomic)', () => {
    const items = [
      { prompt: 'Valid prompt' },
      { prompt: '' }, // Invalid
      { prompt: 'Another valid prompt' }
    ];

    expect(() => buffer.addPrompts(items))
      .toThrow(PromptBufferValidationError);

    // Buffer should be unchanged
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should throw capacity error for batch exceeding limit', () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ prompt: `Prompt ${i}` }));

    expect(() => buffer.addPrompts(items))
      .toThrow(PromptBufferCapacityError);

    // Buffer should be unchanged
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should throw validation error with indices for multiple failures', () => {
    const items = [
      { prompt: 'Valid prompt' },
      { prompt: '', id: 'valid-id' }, // Invalid prompt
      { prompt: 'Valid prompt', id: '' }, // Invalid id
    ];

    try {
      buffer.addPrompts(items);
      fail('Should have thrown validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(PromptBufferValidationError);
      const validationError = error as PromptBufferValidationError;
      expect(validationError.errors).toContain('items[1].prompt must be non-empty string');
      expect(validationError.errors).toContain('items[2].id must be non-empty string when provided');
    }
  });
});

describe('PromptBuffer state management', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 5
    });
  });

  it('should start in active state', () => {
    expect(buffer.getState()).toBe('active');
  });

  it('should transition to aborted on dispose', async () => {
    await buffer.dispose();
    expect(buffer.getState()).toBe('aborted');
  });

  it('should preserve buffer contents after abort', async () => {
    buffer.addPrompt({ prompt: 'Test prompt' });
    await buffer.dispose();

    expect(buffer.getBufferContents()).toEqual([{ prompt: 'Test prompt' }]);
  });

  it('should allow clearBuffer after abort', async () => {
    buffer.addPrompt({ prompt: 'Test prompt' });
    await buffer.dispose();

    const cleared = buffer.clearBuffer();
    expect(cleared).toEqual([{ prompt: 'Test prompt' }]);
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should block operations after abort', async () => {
    await buffer.dispose();

    expect(() => buffer.addPrompt({ prompt: 'Test' }))
      .toThrow(PromptBufferStateError);
    expect(() => buffer.addPrompts([{ prompt: 'Test' }]))
      .toThrow(PromptBufferStateError);
    expect(() => buffer.onDataAvailable())
      .toThrow(PromptBufferStateError);
    expect(() => buffer.restoreLastYield())
      .toThrow(PromptBufferStateError);
  });
});

describe('PromptBuffer buffer management', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    });
  });

  it('should return read-only buffer contents', () => {
    buffer.addPrompt({ prompt: 'Test prompt' });
    const contents = buffer.getBufferContents();

    // Modify returned array - should not affect buffer
    contents.push({ prompt: 'Added prompt' });

    expect(buffer.getBufferLength()).toBe(1);
    expect(buffer.getBufferContents()).toEqual([{ prompt: 'Test prompt' }]);
  });

  it('should clear buffer and return contents', () => {
    buffer.addPrompt({ prompt: 'First' });
    buffer.addPrompt({ prompt: 'Second' });

    const cleared = buffer.clearBuffer();

    expect(cleared).toEqual([
      { prompt: 'First' },
      { prompt: 'Second' }
    ]);
    expect(buffer.getBufferLength()).toBe(0);
  });

  it('should return correct buffer length', () => {
    expect(buffer.getBufferLength()).toBe(0);

    buffer.addPrompt({ prompt: 'First' });
    expect(buffer.getBufferLength()).toBe(1);

    buffer.addPrompt({ prompt: 'Second' });
    expect(buffer.getBufferLength()).toBe(2);
  });
});

describe('PromptBuffer onDataAvailable', () => {
  let buffer: PromptBuffer<any>;

  beforeEach(() => {
    buffer = new PromptBuffer({
      mode: 'serial',
      formatOutput: mockFormatOutput,
      maxOutputLength: 100,
      maxBufferLength: 10
    });
  });

  it('should resolve immediately if buffer has data', async () => {
    buffer.addPrompt({ prompt: 'Test' });

    const promise = buffer.onDataAvailable();
    await expect(promise).resolves.toBeUndefined();
  });

  it('should wait for data to arrive', async () => {
    const promise = buffer.onDataAvailable();

    // Promise should be pending
    let resolved = false;
    promise.then(() => { resolved = true; });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(resolved).toBe(false);

    // Add data - promise should resolve
    buffer.addPrompt({ prompt: 'Test' });
    await expect(promise).resolves.toBeUndefined();
  });

  it('should resolve multiple concurrent calls simultaneously', async () => {
    const promises = [
      buffer.onDataAvailable(),
      buffer.onDataAvailable(),
      buffer.onDataAvailable()
    ];

    // Add data - all promises should resolve
    buffer.addPrompt({ prompt: 'Test' });

    await expect(Promise.all(promises)).resolves.toEqual([
      undefined,
      undefined,
      undefined
    ]);
  });

  it('should reject after abort', async () => {
    const promise = buffer.onDataAvailable();

    await buffer.dispose('test reason');

    await expect(promise).rejects.toBeInstanceOf(PromptBufferAbortError);
  });

  it('should throw state error when called after abort', async () => {
    await buffer.dispose();

    expect(() => buffer.onDataAvailable())
      .toThrow(PromptBufferStateError);
  });
});