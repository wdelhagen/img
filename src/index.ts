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

// SDK Integration Example Types (for reference)
export type SDKUserMessage = {
  type: "user";
  message: {
    role: "user";
    content: string;
  };
};

/** Example formatOutput function for Claude Code SDK integration */
export const createSDKFormatOutput = (): ((content: string) => SDKUserMessage) => {
  return (content: string): SDKUserMessage => ({
    type: "user",
    message: {
      role: "user",
      content,
    },
  });
};