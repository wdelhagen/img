/**
 * Claude Code SDK Integration Reference Implementation
 *
 * This file demonstrates how PromptBuffer integrates with the Claude Code TypeScript SDK.
 * It provides working examples of both batch and serial modes with the SDK's query() method.
 */

import { PromptBuffer } from './PromptBuffer';
import type { PromptBufferItem } from './types';

// SDK Types (matching the design specification)
export interface SDKUserMessage {
  type: 'user';
  message: string;
}

export interface SDKResponse {
  id: string;
  content: string;
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
  };
}

export interface SDKOptions {
  model?: string;
  max_tokens?: number;
  temperature?: number;
  system?: string;
}

// Mock Claude Code SDK that accepts AsyncIterable input
export class ClaudeCodeSDK {
  private options: SDKOptions;

  constructor(options: SDKOptions = {}) {
    this.options = {
      model: 'claude-sonnet-4',
      max_tokens: 4000,
      temperature: 0.7,
      ...options
    };
  }

  /**
   * Query method that accepts AsyncIterable<SDKUserMessage> for streaming input
   * This demonstrates the interface that PromptBuffer must support
   */
  async query(
    messages: AsyncIterable<SDKUserMessage> | SDKUserMessage[],
    options?: Partial<SDKOptions>
  ): Promise<SDKResponse> {
    const finalOptions = { ...this.options, ...options };
    const collectedMessages: SDKUserMessage[] = [];

    // Handle both AsyncIterable and array inputs
    if (Symbol.asyncIterator in messages) {
      // Consume AsyncIterable (this is what PromptBuffer provides)
      for await (const message of messages) {
        collectedMessages.push(message);

        // Simulate SDK processing time between prompts
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    } else {
      // Handle static array
      collectedMessages.push(...messages);
    }

    // Simulate API call processing
    await new Promise(resolve => setTimeout(resolve, 50));

    // Mock response based on collected messages
    const combinedContent = collectedMessages
      .map(msg => msg.message)
      .join('\n---\n');

    return {
      id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      content: `Response to: ${combinedContent}`,
      model: finalOptions.model || 'claude-sonnet-4',
      usage: {
        input_tokens: combinedContent.length,
        output_tokens: 150
      }
    };
  }

  /**
   * Stream method that processes messages one by one as they arrive
   * Demonstrates real-time processing of AsyncIterable input
   */
  async *stream(
    messages: AsyncIterable<SDKUserMessage>,
    options?: Partial<SDKOptions>
  ): AsyncGenerator<{ type: 'delta' | 'complete'; content: string; message?: SDKUserMessage }> {
    let messageCount = 0;

    for await (const message of messages) {
      messageCount++;

      // Yield processing start
      yield {
        type: 'delta',
        content: `Processing message ${messageCount}: "${message.message.substring(0, 50)}..."`,
        message
      };

      // Simulate processing time
      await new Promise(resolve => setTimeout(resolve, 100));

      // Yield completion for this message
      yield {
        type: 'complete',
        content: `Completed processing message ${messageCount}`,
        message
      };
    }

    // Final completion
    yield {
      type: 'complete',
      content: `Stream complete. Processed ${messageCount} messages.`
    };
  }
}

// formatOutput function for SDK integration
export const createSDKFormatOutput = (): ((content: string) => SDKUserMessage) => {
  return (content: string): SDKUserMessage => ({
    type: 'user',
    message: content
  });
};

// Reference Implementation Examples
export class PromptBufferSDKExamples {

  /**
   * Example 1: Serial Mode with SDK
   * Demonstrates one-at-a-time prompt processing
   */
  static async serialModeExample(): Promise<SDKResponse> {
    const sdk = new ClaudeCodeSDK({
      model: 'claude-sonnet-4',
      max_tokens: 2000
    });

    const buffer = new PromptBuffer<SDKUserMessage>({
      mode: 'serial',
      formatOutput: createSDKFormatOutput(),
      maxOutputLength: 4000,
      maxBufferLength: 20
    });

    // Add prompts to buffer
    const prompts: PromptBufferItem[] = [
      { prompt: 'What is TypeScript?', id: 'q1' },
      { prompt: 'How do async iterators work?', id: 'q2' },
      { prompt: 'Explain the benefits of strong typing.', id: 'q3' }
    ];

    prompts.forEach(prompt => buffer.addPrompt(prompt));

    // Signal completion so the AsyncIterator will finish
    // In real usage, this might be called when the conversation turn is complete
    setTimeout(() => buffer.dispose(), 100);

    // SDK consumes the buffer via AsyncIterable interface
    const response = await sdk.query(buffer);

    return response;
  }

  /**
   * Example 2: Batch Mode with SDK
   * Demonstrates concatenated prompt processing
   */
  static async batchModeExample(): Promise<SDKResponse> {
    const sdk = new ClaudeCodeSDK({
      model: 'claude-sonnet-4',
      temperature: 0.3
    });

    const buffer = new PromptBuffer<SDKUserMessage>({
      mode: 'batch',
      separator: '\n\n---\n\n',
      formatOutput: createSDKFormatOutput(),
      maxOutputLength: 8000,
      maxBufferLength: 50
    });

    // Add multiple related prompts that should be processed together
    buffer.addPrompts([
      { prompt: 'I need help with a TypeScript project.', id: 'intro' },
      { prompt: 'The project uses async generators for data streaming.', id: 'context1' },
      { prompt: 'I want to ensure proper error handling and memory management.', id: 'context2' },
      { prompt: 'Can you provide recommendations for best practices?', id: 'question' }
    ]);

    // Signal completion for batch processing
    setTimeout(() => buffer.dispose(), 100);

    const response = await sdk.query(buffer);

    return response;
  }

  /**
   * Example 3: Real-time Streaming with SDK
   * Demonstrates processing prompts as they arrive
   */
  static async streamingExample(): Promise<string[]> {
    const sdk = new ClaudeCodeSDK();

    const buffer = new PromptBuffer<SDKUserMessage>({
      mode: 'serial',
      formatOutput: createSDKFormatOutput(),
      maxOutputLength: 1000,
      maxBufferLength: 10
    });

    // Start consuming the stream
    const streamResults: string[] = [];
    const streamPromise = (async () => {
      for await (const event of sdk.stream(buffer)) {
        streamResults.push(`[${event.type}] ${event.content}`);
      }
    })();

    // Add prompts over time
    setTimeout(() => buffer.addPrompt({ prompt: 'First question', id: '1' }), 10);
    setTimeout(() => buffer.addPrompt({ prompt: 'Second question', id: '2' }), 50);
    setTimeout(() => buffer.addPrompt({ prompt: 'Final question', id: '3' }), 100);
    setTimeout(() => buffer.dispose(), 200);

    await streamPromise;
    return streamResults;
  }

  /**
   * Example 4: Yield Recovery with SDK
   * Demonstrates interruption handling and recovery
   */
  static async yieldRecoveryExample(): Promise<{
    initialResponse: SDKResponse | null,
    recoveredResponse: SDKResponse
  }> {
    const sdk = new ClaudeCodeSDK();

    // First buffer for initial processing
    const buffer1 = new PromptBuffer<SDKUserMessage>({
      mode: 'serial',
      formatOutput: createSDKFormatOutput(),
      maxOutputLength: 1000,
      maxBufferLength: 5
    });

    buffer1.addPrompts([
      { prompt: 'Important question 1', id: 'imp1' },
      { prompt: 'Important question 2', id: 'imp2' }
    ]);

    // Process first item to demonstrate yield
    const iterator = buffer1[Symbol.asyncIterator]();
    const firstResult = await iterator.next();
    console.log('First result:', firstResult.value.message);

    // Now restore the yielded item to demonstrate recovery
    const wasRestored = buffer1.restoreLastYield();
    console.log('Yield restored:', wasRestored);

    // Create second buffer for the SDK query (since iterator can only be used once)
    const buffer2 = new PromptBuffer<SDKUserMessage>({
      mode: 'serial',
      formatOutput: createSDKFormatOutput(),
      maxOutputLength: 1000,
      maxBufferLength: 5
    });

    // Add the recovered content plus remaining
    const recoveredContents = buffer1.getBufferContents();
    recoveredContents.forEach(item => buffer2.addPrompt(item));

    setTimeout(() => buffer2.dispose(), 10);
    const recoveredResponse = await sdk.query(buffer2);

    return { initialResponse: null, recoveredResponse };
  }

  /**
   * Example 5: Concurrent Operations with SDK
   * Demonstrates safe concurrent prompt additions
   */
  static async concurrentExample(): Promise<SDKResponse> {
    const sdk = new ClaudeCodeSDK();

    const buffer = new PromptBuffer<SDKUserMessage>({
      mode: 'batch',
      separator: ' | ',
      formatOutput: createSDKFormatOutput(),
      maxOutputLength: 5000,
      maxBufferLength: 100
    });

    // Start SDK consumption
    const queryPromise = sdk.query(buffer);

    // Simulate concurrent prompt additions from different sources
    const concurrentAdds = Array.from({ length: 10 }, (_, i) =>
      new Promise<void>(resolve => {
        setTimeout(() => {
          buffer.addPrompt({
            prompt: `Concurrent prompt ${i + 1}`,
            id: `conc-${i + 1}`
          });
          resolve();
        }, Math.random() * 50);
      })
    );

    // Wait for all concurrent additions to complete
    await Promise.all(concurrentAdds);

    // Signal completion after all prompts are added
    setTimeout(() => buffer.dispose(), 100);

    // Get the SDK response
    const response = await queryPromise;

    return response;
  }
}

// Usage demonstration
export const demonstrateSDKIntegration = async (): Promise<void> => {
  console.log('🚀 PromptBuffer SDK Integration Examples\n');

  try {
    console.log('1. Serial Mode Example:');
    const serialResult = await PromptBufferSDKExamples.serialModeExample();
    console.log(`   Response: ${serialResult.content.substring(0, 100)}...\n`);

    console.log('2. Batch Mode Example:');
    const batchResult = await PromptBufferSDKExamples.batchModeExample();
    console.log(`   Response: ${batchResult.content.substring(0, 100)}...\n`);

    console.log('3. Streaming Example:');
    const streamResults = await PromptBufferSDKExamples.streamingExample();
    console.log(`   Stream events: ${streamResults.length} events\n`);

    console.log('4. Yield Recovery Example:');
    const recoveryResult = await PromptBufferSDKExamples.yieldRecoveryExample();
    console.log(`   Recovery successful: ${recoveryResult.recoveredResponse.id}\n`);

    console.log('5. Concurrent Example:');
    const concurrentResult = await PromptBufferSDKExamples.concurrentExample();
    console.log(`   Concurrent processing: ${concurrentResult.usage.input_tokens} tokens\n`);

    console.log('✅ All SDK integration examples completed successfully!');

  } catch (error) {
    console.error('❌ SDK integration example failed:', error);
    throw error;
  }
};