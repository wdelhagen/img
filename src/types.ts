/**
 * Core types for the PromptBuffer component
 */

/** Atomic unit of data stored in the buffer */
export type PromptBufferItem = {
  prompt: string; // User prompt content
  id?: string; // Optional caller-provided identifier for correlation
};

/** Array type for buffer contents returned by public accessors */
export type PromptBufferContents = PromptBufferItem[];

/** Lifecycle state of the PromptBuffer */
export type PromptBufferState = "active" | "aborted" | "terminated";

/** Arguments passed to onYield callback after formatting, before yield */
export type onYieldArgs<T> = {
  output: T; // Formatted output that will be yielded to consumer
  items: PromptBufferItem[]; // Original buffer items that contributed to output
};

/** Logger interface for observability */
export interface Logger {
  debug(message: string, data?: any): void; // Debug-level logging
  warn(message: string, data?: any): void; // Warning-level logging
  error(message: string, data?: any): void; // Error-level logging
}

/** Configuration for serial mode - yields one prompt at a time */
export type SerialConfig<T> = {
  mode: "serial";
  formatOutput: (content: string) => T; // Transform string content to output type T
  maxOutputLength: number; // Maximum length for individual prompt
  maxBufferLength: number; // Maximum number of items in buffer
  logger?: Logger; // Optional logger
  onYield?: (args: onYieldArgs<T>) => void; // Optional synchronous callback before yield
};

/** Configuration for batch mode - concatenates all buffered prompts */
export type BatchConfig<T> = {
  mode: "batch";
  separator: string; // String to join prompts (must be non-empty)
  formatOutput: (content: string) => T; // Transform concatenated string to output type T
  maxOutputLength: number; // Maximum length for concatenated output
  maxBufferLength: number; // Maximum number of items in buffer
  logger?: Logger; // Optional logger
  onYield?: (args: onYieldArgs<T>) => void; // Optional synchronous callback before yield
};

/** Discriminated union: mode determines which config structure is used */
export type PromptBufferConfig<T> = SerialConfig<T> | BatchConfig<T>;

/** Internal type for data ready promise resolution */
export type DataReadyResult = boolean | Error;