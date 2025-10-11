import { AbstractPromptBuffer } from "./AbstractPromptBuffer";
import type { SerialPromptBufferConfig, PromptBufferItem } from "./types";
import { PromptBufferOutputLimitError } from "./errors";

export class SerialPromptBuffer<T> extends AbstractPromptBuffer<T> {
  constructor(config: SerialPromptBufferConfig<T>) {
    super(config);
  }

  protected _validateOutputLimit(data: PromptBufferItem[]): void {
    // Validate each prompt individually
    for (let i = 0; i < data.length; i++) {
      const prompt = data[i].prompt;
      if (prompt.length > this.config.maxOutputLength) {
        throw new PromptBufferOutputLimitError(
          prompt.length,
          this.config.maxOutputLength
        );
      }
    }
  }

  protected _processYield(): T {
    // Read first item from buffer (read-only)
    const item = this._buffer[0];
    const content = item.prompt;

    // Transform content into output format
    const output = this.formatOutput(content);

    // Call onYield callback with transformed output - if throws, buffer unchanged
    this.onYield?.({ output, items: [item] });

    // Cache item before removing from buffer (for yield recovery)
    this.lastYieldCache = [item];

    // Shift first item from buffer
    this._buffer.shift();

    return output;
  }
}
