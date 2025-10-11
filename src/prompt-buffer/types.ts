export type PromptBufferItem = {
  prompt: string;
  id: string;
};

export type PromptBufferContents = PromptBufferItem[];

export type PromptBufferState = "active" | "aborted" | "terminated";

export type DataReadyResult = true | Error;

export type onYieldArgs<T> = {
  output: T;
  items: PromptBufferItem[];
};

export interface Logger {
  debug(message: string, data?: any): void;
  warn(message: string, data?: any): void;
  error(message: string, data?: any): void;
}

export interface AbstractPromptBufferConfig<T> {
  formatOutput: (content: string) => T;
  maxOutputLength: number;
  maxBufferLength: number;
  logger?: Logger;
  onYield?: (args: onYieldArgs<T>) => void;
}

export interface BatchedPromptBufferConfig<T>
  extends AbstractPromptBufferConfig<T> {
  separator: string;
}

export type SerialPromptBufferConfig<T> = AbstractPromptBufferConfig<T>;
