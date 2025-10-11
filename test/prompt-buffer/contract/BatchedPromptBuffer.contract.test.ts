import { BatchedPromptBuffer } from "../../../src/prompt-buffer/BatchedPromptBuffer";
import { PromptBufferValidationError } from "../../../src/prompt-buffer/errors";

describe("BatchedPromptBuffer Contract", () => {
  describe("Constructor Validation - Separator", () => {
    it("should throw PromptBufferValidationError when separator is not a string", () => {
      expect(() => {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: 123 as any,
        });
      }).toThrow(PromptBufferValidationError);
    });

    it("should throw PromptBufferValidationError when separator is empty string", () => {
      expect(() => {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "",
        });
      }).toThrow(PromptBufferValidationError);
    });

    it("should throw PromptBufferValidationError when separator exceeds maxOutputLength", () => {
      expect(() => {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10,
          maxBufferLength: 100,
          separator: "this is a very long separator that exceeds the limit",
        });
      }).toThrow(PromptBufferValidationError);
    });

    it("should include 'separator must be non-empty string' in error for non-string", () => {
      try {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: null as any,
        });
        fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(PromptBufferValidationError);
        expect((error as PromptBufferValidationError).errors).toContain(
          "separator must be non-empty string"
        );
      }
    });

    it("should include 'separator must be non-empty string' in error for empty string", () => {
      try {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "",
        });
        fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(PromptBufferValidationError);
        expect((error as PromptBufferValidationError).errors).toContain(
          "separator must be non-empty string"
        );
      }
    });

    it("should include 'separator length exceeds maxOutputLength' in error when too long", () => {
      try {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 5,
          maxBufferLength: 100,
          separator: "too long separator",
        });
        fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(PromptBufferValidationError);
        expect((error as PromptBufferValidationError).errors).toContain(
          "separator length exceeds maxOutputLength"
        );
      }
    });

    it("should accept whitespace-only separator", () => {
      expect(() => {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "   ",
        });
      }).not.toThrow();
    });

    it("should accept separator with newlines", () => {
      expect(() => {
        new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n\n---\n\n",
        });
      }).not.toThrow();
    });
  });

  describe("Class-Specific Behavior", () => {
    it("should exist and be instantiable with valid config", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => ({ content: s }),
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      expect(buffer).toBeInstanceOf(BatchedPromptBuffer);
    });

    it("should accept generic type parameter", () => {
      type CustomMessage = { text: string; timestamp: number };

      const buffer = new BatchedPromptBuffer<CustomMessage>({
        formatOutput: (content: string): CustomMessage => ({
          text: content,
          timestamp: Date.now(),
        }),
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: " ",
      });

      expect(buffer).toBeInstanceOf(BatchedPromptBuffer);
    });
  });
});
