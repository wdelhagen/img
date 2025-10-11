import { AbstractPromptBuffer } from "./AbstractPromptBuffer";
import type { BatchedPromptBufferConfig, PromptBufferItem } from "./types";
import {
  PromptBufferValidationError,
  PromptBufferOutputLimitError,
} from "./errors";

export class BatchedPromptBuffer<T> extends AbstractPromptBuffer<T> {
  private readonly separator: string;

  constructor(config: BatchedPromptBufferConfig<T>) {
    // Validate separator before calling super
    const errors: string[] = [];

    // Check if separator is a string and not empty
    if (typeof config.separator !== "string" || config.separator === "") {
      errors.push("separator must be non-empty string");
    } else if (
      typeof config.maxOutputLength === "number" &&
      config.maxOutputLength > 0 &&
      config.separator.length > config.maxOutputLength
    ) {
      // Only validate separator length against maxOutputLength if maxOutputLength is valid
      errors.push("separator length exceeds maxOutputLength");
    }

    if (errors.length > 0) {
      throw new PromptBufferValidationError(errors);
    }

    super(config);

    this.separator = config.separator;
  }

  protected _calculateBatchedLength(): number {
    if (this._buffer.length === 0) return 0;

    const promptsLength = this._buffer.reduce(
      (sum, item) => sum + item.prompt.length,
      0
    );
    const separatorsLength = (this._buffer.length - 1) * this.separator.length;
    return promptsLength + separatorsLength;
  }

  protected _validateOutputLimit(data: PromptBufferItem[]): void {
    // Calculate current buffer length
    const currentBatchedLength = this._calculateBatchedLength();

    // Calculate new data length
    const newDataLength = data.reduce((sum, item) => sum + item.prompt.length, 0);

    // Calculate separators needed:
    // - Between current buffer and first new item (if buffer not empty)
    // - Between new items
    const currentBufferSeparators =
      currentBatchedLength > 0 ? this.separator.length : 0;
    const newDataSeparators = (data.length - 1) * this.separator.length;

    const totalLength =
      currentBatchedLength +
      currentBufferSeparators +
      newDataLength +
      newDataSeparators;

    if (totalLength > this.config.maxOutputLength) {
      throw new PromptBufferOutputLimitError(
        totalLength,
        this.config.maxOutputLength
      );
    }
  }

  protected _processYield(): T {
    // Concatenate all buffer items with separator (read-only)
    const content = this._buffer
      .map((item) => item.prompt)
      .join(this.separator);

    // Copy items for callback (read-only)
    const items = [...this._buffer];

    // Transform content into output format
    const output = this.formatOutput(content);

    // Call onYield callback with transformed output - if throws, buffer unchanged
    this.onYield?.({ output, items });

    // Cache items before clearing buffer (for yield recovery)
    this.lastYieldCache = [...this._buffer];

    // Clear buffer
    this._buffer.length = 0;

    return output;
  }
}
