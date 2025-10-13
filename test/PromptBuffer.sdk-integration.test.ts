/**
 * SDK Integration tests for PromptBuffer
 * Tests integration with Claude Code TypeScript SDK patterns
 */

import { PromptBuffer } from '../src/PromptBuffer';
import {
  ClaudeCodeSDK,
  createSDKFormatOutput,
  PromptBufferSDKExamples,
  type SDKUserMessage,
  type SDKResponse
} from '../src/sdk-integration';
import { createMockLogger, delay } from './test-utils';

describe('PromptBuffer SDK Integration', () => {
  describe('SDK Type Compatibility', () => {
    it('should compile with SDKUserMessage type', () => {
      // This test verifies TypeScript compilation with SDK types
      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 1000,
        maxBufferLength: 10
      });

      expect(buffer).toBeDefined();
      expect(buffer.getState()).toBe('active');
    });

    it('should create correct SDK message format', () => {
      const formatOutput = createSDKFormatOutput();
      const result = formatOutput('Test message content');

      expect(result).toEqual({
        type: 'user',
        message: 'Test message content'
      });
      expect(result.type).toBe('user');
      expect(typeof result.message).toBe('string');
    });

    it('should work with SDK formatOutput function', () => {
      const buffer = new PromptBuffer({
        mode: 'batch',
        separator: '\n',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 500,
        maxBufferLength: 5
      });

      buffer.addPrompt({ prompt: 'Hello' });
      buffer.addPrompt({ prompt: 'World' });

      expect(buffer.getBufferLength()).toBe(2);
    });
  });

  describe('AsyncIterable SDK Consumption', () => {
    let sdk: ClaudeCodeSDK;

    beforeEach(() => {
      sdk = new ClaudeCodeSDK({
        model: 'claude-sonnet-4',
        max_tokens: 1000
      });
    });

    it('should allow SDK to consume PromptBuffer via for-await-of', async () => {
      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 200,
        maxBufferLength: 5
      });

      buffer.addPrompts([
        { prompt: 'First message', id: 'msg1' },
        { prompt: 'Second message', id: 'msg2' },
        { prompt: 'Third message', id: 'msg3' }
      ]);

      // Signal completion after enough time for SDK to consume all prompts
      setTimeout(() => buffer.dispose(), 100);

      const response = await sdk.query(buffer);

      expect(response).toBeDefined();
      expect(response.id).toMatch(/^msg_/);
      expect(response.content).toContain('First message');
      expect(response.content).toContain('Second message');
      expect(response.content).toContain('Third message');
      expect(response.model).toBe('claude-sonnet-4');
      expect(typeof response.usage.input_tokens).toBe('number');
      expect(typeof response.usage.output_tokens).toBe('number');
    });

    it('should handle serial mode with SDK query method', async () => {
      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 100,
        maxBufferLength: 10
      });

      buffer.addPrompt({ prompt: 'What is TypeScript?', id: 'typescript-q' });
      buffer.addPrompt({ prompt: 'How do promises work?', id: 'promises-q' });

      // Signal completion after enough time for SDK to consume all prompts
      setTimeout(() => buffer.dispose(), 100);

      const response = await sdk.query(buffer);

      expect(response.content).toContain('What is TypeScript?');
      expect(response.content).toContain('How do promises work?');
      // Serial mode should separate the messages
      expect(response.content).toContain('---');
    });

    it('should handle batch mode with SDK query method', async () => {
      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'batch',
        separator: ' | ',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 200,
        maxBufferLength: 10
      });

      buffer.addPrompts([
        { prompt: 'Context: I am learning programming' },
        { prompt: 'Question: What should I learn first?' }
      ]);

      // Signal completion after enough time for SDK to consume all prompts
      setTimeout(() => buffer.dispose(), 100);

      const response = await sdk.query(buffer);

      // Batch mode should concatenate with separator
      expect(response.content).toContain('Context: I am learning programming | Question: What should I learn first?');
    });

    it('should handle empty buffer gracefully', async () => {
      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 100,
        maxBufferLength: 5
      });

      // Don't add any prompts - signal completion immediately
      setTimeout(() => buffer.dispose(), 10);

      const response = await sdk.query(buffer);

      expect(response).toBeDefined();
      expect(response.content).toContain('Response to: ');
      expect(response.usage.input_tokens).toBe(0);
    });

    it('should work with SDK streaming interface', async () => {
      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 100,
        maxBufferLength: 5
      });

      // Add prompts
      buffer.addPrompt({ prompt: 'Stream test 1', id: 's1' });
      buffer.addPrompt({ prompt: 'Stream test 2', id: 's2' });

      // Signal completion after enough time for SDK streaming (which takes longer)
      setTimeout(() => buffer.dispose(), 300);

      const events: string[] = [];

      // Consume stream
      for await (const event of sdk.stream(buffer)) {
        events.push(`${event.type}: ${event.content}`);
      }

      expect(events.length).toBeGreaterThan(0);
      expect(events.some(e => e.includes('Stream test 1'))).toBe(true);
      expect(events.some(e => e.includes('Stream test 2'))).toBe(true);
      expect(events.some(e => e.includes('Stream complete'))).toBe(true);
    });
  });

  describe('SDK Integration Examples', () => {
    it('should execute serial mode example successfully', async () => {
      const response = await PromptBufferSDKExamples.serialModeExample();

      expect(response).toBeDefined();
      expect(response.content).toContain('What is TypeScript?');
      expect(response.content).toContain('How do async iterators work?');
      expect(response.content).toContain('strong typing');
      expect(response.model).toBe('claude-sonnet-4');
      expect(response.usage.input_tokens).toBeGreaterThan(0);
    });

    it('should execute batch mode example successfully', async () => {
      const response = await PromptBufferSDKExamples.batchModeExample();

      expect(response).toBeDefined();
      expect(response.content).toContain('TypeScript project');
      expect(response.content).toContain('async generators');
      expect(response.content).toContain('best practices');
      expect(response.model).toBe('claude-sonnet-4');
      expect(response.usage.input_tokens).toBeGreaterThan(0);
    });

    it('should execute streaming example successfully', async () => {
      const streamResults = await PromptBufferSDKExamples.streamingExample();

      expect(Array.isArray(streamResults)).toBe(true);
      expect(streamResults.length).toBeGreaterThan(0);

      // Should contain processing events
      const processingEvents = streamResults.filter(r => r.includes('Processing message'));
      const completedEvents = streamResults.filter(r => r.includes('Completed processing'));

      expect(processingEvents.length).toBeGreaterThan(0);
      expect(completedEvents.length).toBeGreaterThan(0);
    });

    it('should execute yield recovery example successfully', async () => {
      const result = await PromptBufferSDKExamples.yieldRecoveryExample();

      expect(result).toBeDefined();
      expect(result.recoveredResponse).toBeDefined();
      expect(result.recoveredResponse.content).toContain('Important question');
      expect(result.recoveredResponse.id).toMatch(/^msg_/);
    });

    it('should execute concurrent example successfully', async () => {
      const response = await PromptBufferSDKExamples.concurrentExample();

      expect(response).toBeDefined();
      expect(response.content).toContain('Concurrent prompt');
      expect(response.usage.input_tokens).toBeGreaterThan(0);

      // Should contain multiple concurrent prompts
      const promptMatches = response.content.match(/Concurrent prompt \d+/g);
      expect(promptMatches).toBeTruthy();
      expect(promptMatches!.length).toBeGreaterThanOrEqual(5);
    });
  });

  describe('AsyncIterator Protocol Compliance with SDK', () => {
    let sdk: ClaudeCodeSDK;
    let buffer: PromptBuffer<SDKUserMessage>;

    beforeEach(() => {
      sdk = new ClaudeCodeSDK();
      buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 200,
        maxBufferLength: 10
      });
    });

    it('should handle SDK calling iterator.next() multiple times', async () => {
      buffer.addPrompts([
        { prompt: 'Message 1' },
        { prompt: 'Message 2' },
        { prompt: 'Message 3' }
      ]);

      const iterator = buffer[Symbol.asyncIterator]();

      // SDK calls next() sequentially
      const result1 = await iterator.next();
      expect(result1.done).toBe(false);
      expect(result1.value.message).toBe('Message 1');

      const result2 = await iterator.next();
      expect(result2.done).toBe(false);
      expect(result2.value.message).toBe('Message 2');

      const result3 = await iterator.next();
      expect(result3.done).toBe(false);
      expect(result3.value.message).toBe('Message 3');

      // No more messages
      const result4 = await iterator.return('SDK finished');
      expect(result4.done).toBe(true);
    });

    it('should handle SDK aborting during consumption', async () => {
      buffer.addPrompts([
        { prompt: 'Message 1' },
        { prompt: 'Message 2' }
      ]);

      const controller = new AbortController();
      const iterator = buffer[Symbol.asyncIterator](controller.signal);

      // Start consumption
      const result1 = await iterator.next();
      expect(result1.done).toBe(false);

      // SDK aborts
      controller.abort('SDK timeout');

      // Iterator should handle abort gracefully
      const result2 = await iterator.next();
      expect(result2.done).toBe(true);

      expect(buffer.getState()).toBe('aborted');
    });

    it('should handle SDK iterator.return() call', async () => {
      buffer.addPrompt({ prompt: 'Test message' });

      const iterator = buffer[Symbol.asyncIterator]();

      // SDK calls return (early termination)
      const result = await iterator.return('SDK early return');

      expect(result.done).toBe(true);
      expect(result.value).toBe('SDK early return');
      expect(buffer.getState()).toBe('aborted');
    });

    it('should handle SDK iterator.throw() call', async () => {
      buffer.addPrompt({ prompt: 'Test message' });

      const iterator = buffer[Symbol.asyncIterator]();
      const error = new Error('SDK error');

      await expect(iterator.throw(error)).rejects.toThrow('SDK error');
      expect(buffer.getState()).toBe('aborted');
    });
  });

  describe('Real-world SDK Usage Patterns', () => {
    it('should handle SDK with custom options', async () => {
      const sdk = new ClaudeCodeSDK({
        model: 'claude-haiku-3',
        max_tokens: 500,
        temperature: 0.3
      });

      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'batch',
        separator: '\n\n',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 1000,
        maxBufferLength: 20
      });

      buffer.addPrompts([
        { prompt: 'Write a short summary of TypeScript benefits' },
        { prompt: 'Keep it under 100 words' }
      ]);

      // Signal completion after enough time for SDK to consume all prompts
      setTimeout(() => buffer.dispose(), 100);

      const response = await sdk.query(buffer, {
        temperature: 0.1 // Override temperature
      });

      expect(response.model).toBe('claude-haiku-3'); // From constructor
      expect(response.content).toContain('TypeScript benefits');
    });

    it('should handle large message batches with SDK', async () => {
      const sdk = new ClaudeCodeSDK();

      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'batch',
        separator: ' ',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 5000,
        maxBufferLength: 100
      });

      // Add many small messages
      const messages = Array.from({ length: 50 }, (_, i) => ({
        prompt: `Word${i + 1}`,
        id: `w${i + 1}`
      }));

      buffer.addPrompts(messages);

      // Signal completion after enough time for SDK to consume all prompts
      setTimeout(() => buffer.dispose(), 100);

      const response = await sdk.query(buffer);

      expect(response.content).toContain('Word1');
      expect(response.content).toContain('Word50');
      expect(response.usage.input_tokens).toBeGreaterThan(200); // 50 words + separators
    });

    it('should handle SDK timeout scenarios gracefully', async () => {
      const sdk = new ClaudeCodeSDK();

      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 100,
        maxBufferLength: 5
      });

      buffer.addPrompt({ prompt: 'Quick test' });

      // Simulate SDK with abort controller
      const controller = new AbortController();

      // Signal completion after short delay
      setTimeout(() => buffer.dispose(), 50);

      const queryPromise = sdk.query(buffer);

      // Abort after short delay (simulating timeout)
      setTimeout(() => controller.abort('Timeout'), 25);

      // Should complete normally since we added the prompt before abort
      const response = await queryPromise;
      expect(response).toBeDefined();
    });
  });

  describe('Performance with SDK Integration', () => {
    it('should handle rapid prompt additions with SDK consumption', async () => {
      const sdk = new ClaudeCodeSDK();

      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 500,
        maxBufferLength: 50
      });

      // Start SDK consumption
      const queryPromise = sdk.query(buffer);

      // Rapidly add prompts
      const addPromises = Array.from({ length: 20 }, async (_, i) => {
        await delay(i * 2); // Staggered by 2ms each
        buffer.addPrompt({ prompt: `Rapid ${i + 1}`, id: `r${i + 1}` });
      });

      await Promise.all(addPromises);

      // Signal completion after all prompts added (needs time for 20 prompts * 10ms each = 200ms+)
      setTimeout(() => buffer.dispose(), 300);

      const response = await queryPromise;

      expect(response.content).toContain('Rapid 1');
      expect(response.content).toContain('Rapid 20');
      expect(response.usage.input_tokens).toBeGreaterThan(50);
    });

    it('should maintain FIFO order with SDK consumption', async () => {
      const sdk = new ClaudeCodeSDK();

      const buffer = new PromptBuffer<SDKUserMessage>({
        mode: 'serial',
        formatOutput: createSDKFormatOutput(),
        maxOutputLength: 200,
        maxBufferLength: 30
      });

      // Add prompts in specific order
      const orderedPrompts = ['First', 'Second', 'Third', 'Fourth', 'Fifth'];
      orderedPrompts.forEach((prompt, i) => {
        buffer.addPrompt({ prompt, id: `order-${i}` });
      });

      // Signal completion after enough time for SDK to consume all prompts
      setTimeout(() => buffer.dispose(), 100);

      const response = await sdk.query(buffer);

      // Verify order is maintained (serial mode separates with ---)
      const parts = response.content.split('---').map(p => p.trim());
      expect(parts).toContain('Response to: First');
      expect(parts).toContain('Second');
      expect(parts).toContain('Third');

      // Verify First comes before Second in the response
      const firstIndex = response.content.indexOf('First');
      const secondIndex = response.content.indexOf('Second');
      expect(firstIndex).toBeLessThan(secondIndex);
    });
  });
});