/**
 * Test utilities for PromptBuffer testing
 */

import { Logger, PromptBufferItem, onYieldArgs } from '../src/types';

/** Create mock logger that records calls */
export const createMockLogger = (): Logger & {
  calls: { level: string; message: string; data?: any }[];
} => {
  const calls: { level: string; message: string; data?: any }[] = [];

  return {
    calls,
    debug: (message: string, data?: any) => calls.push({ level: 'debug', message, data }),
    warn: (message: string, data?: any) => calls.push({ level: 'warn', message, data }),
    error: (message: string, data?: any) => calls.push({ level: 'error', message, data }),
  };
};

/** Create spy for onYield callback with configurable throw behavior */
export const createOnYieldSpy = <T>(shouldThrow = false, throwError?: Error) => {
  const calls: onYieldArgs<T>[] = [];
  const spy = jest.fn((args: onYieldArgs<T>) => {
    calls.push(args);
    if (shouldThrow) {
      throw throwError || new Error('onYield test error');
    }
  });

  return { spy, calls };
};

/** Generate array of delayed addPrompt operations for concurrent testing */
export const staggeredPrompts = (count: number, maxDelayMs: number = 50): PromptBufferItem[] => {
  return Array.from({ length: count }, (_, i) => ({
    prompt: `Test prompt ${i + 1}`,
    id: `id-${i + 1}`
  }));
};

/** Helper to execute concurrent addPrompt operations with staggered timing */
export const executeConcurrentAdds = async <T>(
  buffer: { addPrompt: (item: PromptBufferItem) => void },
  items: PromptBufferItem[],
  maxDelayMs: number = 50
): Promise<void> => {
  const operations = items.map((item, index) =>
    new Promise<void>(resolve => {
      const delay = Math.random() * maxDelayMs;
      setTimeout(() => {
        buffer.addPrompt(item);
        resolve();
      }, delay);
    })
  );

  await Promise.all(operations);
};

/** Helper to consume AsyncIterator using for-await-of pattern (mimics SDK) */
export const consumeIterator = async <T>(
  iterator: AsyncIterator<T>,
  signal?: AbortSignal,
  maxItems: number = 100
): Promise<T[]> => {
  const results: T[] = [];
  let count = 0;

  try {
    while (count < maxItems && !signal?.aborted) {
      const { value, done } = await iterator.next();
      if (done) break;
      results.push(value);
      count++;
    }
  } catch (error) {
    // Allow iterator to be consumed even if it throws
    throw error;
  }

  return results;
};

/** Create delay promise for testing timing */
export const delay = (ms: number): Promise<void> =>
  new Promise(resolve => setTimeout(resolve, ms));

/** Validate FIFO order of items */
export const validateFIFOOrder = (items: PromptBufferItem[], expectedOrder: string[]): boolean => {
  if (items.length !== expectedOrder.length) return false;
  return items.every((item, index) => item.id === expectedOrder[index]);
};

/** Mock SDK message type for testing */
export type MockSDKMessage = {
  type: 'user';
  content: string;
};

/** Mock formatOutput function for testing */
export const mockFormatOutput = (content: string): MockSDKMessage => ({
  type: 'user',
  content
});