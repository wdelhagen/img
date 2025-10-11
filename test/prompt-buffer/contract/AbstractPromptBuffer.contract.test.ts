import { BatchedPromptBuffer } from "../../../src/prompt-buffer/BatchedPromptBuffer";
import {
  PromptBufferValidationError,
  PromptBufferStateError,
} from "../../../src/prompt-buffer/errors";

// Use BatchedPromptBuffer as concrete implementation for testing abstract behavior
describe("AbstractPromptBuffer Contract", () => {
  describe("Constructor Validation", () => {
    describe("formatOutput validation", () => {
      it("should throw PromptBufferValidationError when formatOutput is not a function", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: "not a function" as any,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should include 'formatOutput must be function' in error message", () => {
        try {
          new BatchedPromptBuffer({
            formatOutput: null as any,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
          });
          fail("Should have thrown");
        } catch (error) {
          expect(error).toBeInstanceOf(PromptBufferValidationError);
          expect((error as PromptBufferValidationError).errors).toContain(
            "formatOutput must be function"
          );
        }
      });
    });

    describe("maxOutputLength validation", () => {
      it("should throw PromptBufferValidationError when maxOutputLength is not a number", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: "1000" as any,
            maxBufferLength: 100,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should throw PromptBufferValidationError when maxOutputLength is zero", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 0,
            maxBufferLength: 100,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should throw PromptBufferValidationError when maxOutputLength is negative", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: -100,
            maxBufferLength: 100,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should include 'maxOutputLength must be positive number' in error message", () => {
        try {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 0,
            maxBufferLength: 100,
            separator: "\n",
          });
          fail("Should have thrown");
        } catch (error) {
          expect(error).toBeInstanceOf(PromptBufferValidationError);
          expect((error as PromptBufferValidationError).errors).toContain(
            "maxOutputLength must be positive number"
          );
        }
      });
    });

    describe("maxBufferLength validation", () => {
      it("should throw PromptBufferValidationError when maxBufferLength is not a number", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: "100" as any,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should throw PromptBufferValidationError when maxBufferLength is zero", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 0,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should throw PromptBufferValidationError when maxBufferLength is negative", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: -50,
            separator: "\n",
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should include 'maxBufferLength must be positive number' in error message", () => {
        try {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 0,
            separator: "\n",
          });
          fail("Should have thrown");
        } catch (error) {
          expect(error).toBeInstanceOf(PromptBufferValidationError);
          expect((error as PromptBufferValidationError).errors).toContain(
            "maxBufferLength must be positive number"
          );
        }
      });
    });

    describe("logger validation", () => {
      it("should throw PromptBufferValidationError when logger is missing debug method", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
            logger: { warn: () => {}, error: () => {} } as any,
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should throw PromptBufferValidationError when logger is missing warn method", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
            logger: { debug: () => {}, error: () => {} } as any,
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should throw PromptBufferValidationError when logger is missing error method", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
            logger: { debug: () => {}, warn: () => {} } as any,
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should include 'logger must have debug, warn, and error methods' in error message", () => {
        try {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
            logger: { debug: () => {} } as any,
          });
          fail("Should have thrown");
        } catch (error) {
          expect(error).toBeInstanceOf(PromptBufferValidationError);
          expect((error as PromptBufferValidationError).errors).toContain(
            "logger must have debug, warn, and error methods"
          );
        }
      });
    });

    describe("onYield validation", () => {
      it("should throw PromptBufferValidationError when onYield is not a function", () => {
        expect(() => {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
            onYield: "not a function" as any,
          });
        }).toThrow(PromptBufferValidationError);
      });

      it("should include 'onYield must be function' in error message", () => {
        try {
          new BatchedPromptBuffer({
            formatOutput: (s) => s,
            maxOutputLength: 1000,
            maxBufferLength: 100,
            separator: "\n",
            onYield: 123 as any,
          });
          fail("Should have thrown");
        } catch (error) {
          expect(error).toBeInstanceOf(PromptBufferValidationError);
          expect((error as PromptBufferValidationError).errors).toContain(
            "onYield must be function"
          );
        }
      });
    });

    describe("Multiple validation errors", () => {
      it("should collect all validation errors before throwing", () => {
        try {
          new BatchedPromptBuffer({
            formatOutput: "not a function" as any,
            maxOutputLength: 0,
            maxBufferLength: -10,
            separator: "\n",
            onYield: "not a function" as any,
          });
          fail("Should have thrown");
        } catch (error) {
          expect(error).toBeInstanceOf(PromptBufferValidationError);
          const validationError = error as PromptBufferValidationError;
          expect(validationError.errors.length).toBeGreaterThan(1);
          expect(validationError.errors).toContain("formatOutput must be function");
          expect(validationError.errors).toContain("maxOutputLength must be positive number");
          expect(validationError.errors).toContain("maxBufferLength must be positive number");
          expect(validationError.errors).toContain("onYield must be function");
        }
      });
    });
  });

  describe("Initial State", () => {
    it("should return 'active' state after construction", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      expect(buffer.getState()).toBe("active");
    });
  });

  describe("[Symbol.asyncIterator]() Single Invocation", () => {
    it("should succeed on first call and return AsyncIterator", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const iterator = buffer[Symbol.asyncIterator]();
      expect(iterator).toBeDefined();
      expect(typeof iterator.next).toBe("function");
    });

    it("should throw PromptBufferStateError on second call", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      buffer[Symbol.asyncIterator]();

      expect(() => {
        buffer[Symbol.asyncIterator]();
      }).toThrow(PromptBufferStateError);
    });

    it("should include 'Iterator already started' in error message on second call", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      buffer[Symbol.asyncIterator]();

      try {
        buffer[Symbol.asyncIterator]();
        fail("Should have thrown");
      } catch (error) {
        expect(error).toBeInstanceOf(PromptBufferStateError);
        expect((error as Error).message).toContain("Iterator already started");
      }
    });
  });
});
