/**
 * PromptBuffer - Generic prompt buffering with AsyncIterator interface
 *
 * Main exports for public API
 */

// Main class
export { PromptBuffer } from './PromptBuffer';

// Types
export type {
  PromptBufferItem,
  PromptBufferContents,
  PromptBufferState,
  onYieldArgs,
  Logger,
  SerialConfig,
  BatchConfig,
  PromptBufferConfig
} from './types';

// Error classes
export {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferOutputLimitError,
  PromptBufferStateError,
  PromptBufferAbortError
} from './errors';

// SDK Integration (Real Implementation)
export {
  ClaudeCodeSDK,
  PromptBufferSDKExamples,
  demonstrateSDKIntegration,
  createSDKFormatOutput as createClaudeCodeSDKFormatOutput
} from './sdk-integration';

export type {
  SDKUserMessage as ClaudeCodeSDKUserMessage,
  SDKResponse as ClaudeCodeSDKResponse,
  SDKOptions as ClaudeCodeSDKOptions
} from './sdk-integration';

// Legacy SDK Integration Types (deprecated - use ClaudeCodeSDK* types above)
export type SDKUserMessage = {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
};

/** @deprecated Use createClaudeCodeSDKFormatOutput instead */
export const createSDKFormatOutput = (): ((content: string) => SDKUserMessage) => {
  return (content: string): SDKUserMessage => ({
    type: "user",
    message: {
      role: "user",
      content,
    },
  });
};