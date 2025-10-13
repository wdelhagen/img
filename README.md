# PromptBuffer

A TypeScript library for managing streaming user prompts with AsyncIterator interface. Designed for AI agent consumers that need reliable, ordered prompt delivery with support for batch and serial processing modes.

## Features

- **Generic Design**: Works with any output type via configurable `formatOutput` function
- **Two Processing Modes**:
  - **Serial**: Yields one prompt at a time for deterministic processing
  - **Batch**: Concatenates buffered prompts for conversational coherence
- **AsyncIterator Interface**: Standard JavaScript async iteration support
- **Concurrent Safety**: Thread-safe operations with FIFO guarantees
- **Yield Recovery**: Restore previously yielded prompts for interruption handling
- **Abort Support**: Clean cancellation with AbortSignal integration
- **Comprehensive Error Handling**: Structured error classes with metadata

## Installation

```bash
npm install @claude/prompt-buffer
```

## Quick Start

### Serial Mode (One prompt at a time)

```typescript
import { PromptBuffer } from '@claude/prompt-buffer';

// Create buffer that yields individual prompts
const buffer = new PromptBuffer({
  mode: 'serial',
  formatOutput: (content: string) => ({ type: 'user', message: content }),
  maxOutputLength: 1000,
  maxBufferLength: 100
});

// Add prompts
buffer.addPrompt({ prompt: 'Hello, world!' });
buffer.addPrompt({ prompt: 'How are you today?', id: 'greeting-2' });

// Consume with AsyncIterator
for await (const message of buffer) {
  console.log(message);
  // { type: 'user', message: 'Hello, world!' }
  // { type: 'user', message: 'How are you today?' }
}
```

### Batch Mode (Concatenate prompts)

```typescript
const buffer = new PromptBuffer({
  mode: 'batch',
  separator: '\n---\n',
  formatOutput: (content: string) => ({ type: 'user', message: content }),
  maxOutputLength: 2000,
  maxBufferLength: 50
});

// Add multiple prompts
buffer.addPrompts([
  { prompt: 'First question' },
  { prompt: 'Second question' },
  { prompt: 'Third question' }
]);

// Consume - gets single concatenated output
for await (const message of buffer) {
  console.log(message.message);
  // "First question\n---\nSecond question\n---\nThird question"
  break; // Only one yield in batch mode
}
```

## API Reference

### PromptBuffer Constructor

```typescript
new PromptBuffer<T>(config: PromptBufferConfig<T>)
```

**Serial Configuration:**
```typescript
type SerialConfig<T> = {
  mode: "serial";
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
}
```

**Batch Configuration:**
```typescript
type BatchConfig<T> = {
  mode: "batch";
  separator: string;
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
}
```

### Core Methods

#### Adding Prompts
```typescript
// Add single prompt
buffer.addPrompt(item: PromptBufferItem): void

// Add multiple prompts atomically
buffer.addPrompts(items: PromptBufferItem[]): void
```

#### Buffer Management
```typescript
// Get buffer contents (read-only copy)
buffer.getBufferContents(): PromptBufferContents

// Get current buffer length
buffer.getBufferLength(): number

// Clear all buffered prompts
buffer.clearBuffer(): PromptBufferContents
```

#### Async Operations
```typescript
// Wait for data to become available
buffer.onDataAvailable(): Promise<void>

// Get AsyncIterator (can only be called once)
buffer[Symbol.asyncIterator](signal?: AbortSignal): AsyncIterator<T>
```

#### State and Recovery
```typescript
// Get current lifecycle state
buffer.getState(): PromptBufferState // "active" | "aborted" | "terminated"

// Restore last yielded prompt(s) to buffer
buffer.restoreLastYield(): boolean

// Clean shutdown
buffer.dispose(reason?: unknown): Promise<void>

// Wait for cleanup completion
buffer.onCleanupComplete(): Promise<unknown>
```

## Advanced Usage

### Claude Code SDK Integration

```typescript
import {
  PromptBuffer,
  ClaudeCodeSDK,
  createClaudeCodeSDKFormatOutput,
  PromptBufferSDKExamples
} from '@claude/prompt-buffer';

// Real Claude Code SDK integration
const sdk = new ClaudeCodeSDK({
  model: 'claude-sonnet-4',
  max_tokens: 4000
});

const buffer = new PromptBuffer({
  mode: 'batch',
  separator: '\n\n',
  formatOutput: createClaudeCodeSDKFormatOutput(),
  maxOutputLength: 8000,
  maxBufferLength: 20
});

// Add prompts to buffer
buffer.addPrompts([
  { prompt: 'Context: I am working on a TypeScript project.' },
  { prompt: 'Question: What are the best practices for async generators?' }
]);

// Signal completion and let SDK consume the AsyncIterable
setTimeout(() => buffer.dispose(), 10);

// SDK processes all prompts via AsyncIterable interface
const response = await sdk.query(buffer);
console.log(response.content);
```

#### SDK Integration Details

The PromptBuffer provides AsyncIterable compatibility with Claude Code SDK through:

1. **Real AsyncIterable Interface**: SDK consumes prompts via `for await (const message of buffer)`
2. **Proper Completion Handling**: Call `buffer.dispose()` to signal iterator completion
3. **FIFO Processing**: Prompts are delivered to SDK in arrival order
4. **Mode Support**: Both serial (one-at-a-time) and batch (concatenated) modes work with SDK
5. **Error Handling**: SDK receives proper error propagation and abort signals
6. **Memory Safety**: Automatic cleanup and resource management

#### Run Working Examples

```bash
# Run all SDK integration examples
npx ts-node demo-sdk-integration.ts

# Or use the provided examples
import { PromptBufferSDKExamples } from '@claude/prompt-buffer';

// Serial mode example
const serialResult = await PromptBufferSDKExamples.serialModeExample();

// Batch mode example
const batchResult = await PromptBufferSDKExamples.batchModeExample();

// Streaming example
const streamResults = await PromptBufferSDKExamples.streamingExample();

// Yield recovery example
const recoveryResult = await PromptBufferSDKExamples.yieldRecoveryExample();

// Concurrent operations example
const concurrentResult = await PromptBufferSDKExamples.concurrentExample();
```

### Abort Handling

```typescript
const controller = new AbortController();

// Cancel after 30 seconds
setTimeout(() => controller.abort('timeout'), 30000);

try {
  for await (const message of buffer[Symbol.asyncIterator](controller.signal)) {
    // Process messages...
  }
} catch (error) {
  if (error instanceof PromptBufferAbortError) {
    console.log('Processing cancelled:', error.reason);
  }
}
```

### Yield Recovery for Interruption Handling

```typescript
const buffer = new PromptBuffer({ /* config */ });

// Start processing
const iterator = buffer[Symbol.asyncIterator]();
const { value } = await iterator.next();

// Simulate interruption - restore the yielded prompt
if (buffer.restoreLastYield()) {
  console.log('Prompt restored for retry');

  // Can process again
  const iterator2 = buffer[Symbol.asyncIterator]();
  const { value: restored } = await iterator2.next();
  // `restored` will be the same prompt as `value`
}
```

### Custom Logging and Callbacks

```typescript
const logger = {
  debug: (msg: string, data?: any) => console.debug(`[DEBUG] ${msg}`, data),
  warn: (msg: string, data?: any) => console.warn(`[WARN] ${msg}`, data),
  error: (msg: string, data?: any) => console.error(`[ERROR] ${msg}`, data)
};

const buffer = new PromptBuffer({
  mode: 'serial',
  formatOutput: (content) => ({ content }),
  maxOutputLength: 1000,
  maxBufferLength: 10,
  logger,
  onYield: ({ output, items }) => {
    logger.debug(`Yielding ${items.length} item(s):`, output);
  }
});
```

## Error Handling

The library provides structured error classes with metadata:

```typescript
try {
  buffer.addPrompt({ prompt: 'x'.repeat(2000) }); // Exceeds maxOutputLength
} catch (error) {
  if (error instanceof PromptBufferOutputLimitError) {
    console.log(`Output too long: ${error.attemptedLength} > ${error.maxOutputLength}`);
  }
}

try {
  buffer.addPrompts([]); // Empty array
} catch (error) {
  if (error instanceof PromptBufferValidationError) {
    console.log('Validation errors:', error.errors);
  }
}
```

## Error Classes

- **`PromptBufferValidationError`**: Invalid configuration or input
- **`PromptBufferCapacityError`**: Buffer capacity exceeded
- **`PromptBufferOutputLimitError`**: Output length limit exceeded
- **`PromptBufferStateError`**: Invalid operation for current state
- **`PromptBufferAbortError`**: Operation aborted by user

## TypeScript Support

Full TypeScript support with comprehensive type definitions:

```typescript
import type {
  PromptBufferItem,
  PromptBufferContents,
  PromptBufferState,
  PromptBufferConfig,
  SerialConfig,
  BatchConfig,
  onYieldArgs,
  Logger
} from '@claude/prompt-buffer';
```

## Requirements

- Node.js 18+
- TypeScript 5.4+ (for Promise.withResolvers support)

## License

MIT