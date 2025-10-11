import { BatchedPromptBuffer } from "../../../src/prompt-buffer/BatchedPromptBuffer";
import { SerialPromptBuffer } from "../../../src/prompt-buffer/SerialPromptBuffer";
import {
  PromptBufferStateError,
  PromptBufferAbortError,
} from "../../../src/prompt-buffer/errors";

describe("Lifecycle and State Management Contract", () => {
  describe("State Transitions on Abort", () => {
    it("should transition to 'aborted' when AbortSignal fires while awaiting data", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const controller = new AbortController();
      const iterator = buffer[Symbol.asyncIterator](controller.signal);

      // Start iteration (will block waiting for data)
      const nextPromise = iterator.next();

      // Abort while waiting
      controller.abort();

      // Wait for abort to process
      await nextPromise.catch(() => {}); // May reject with abort error

      expect(buffer.getState()).toBe("aborted");
    });

    it("should transition to 'aborted' when generator.return() is called", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const iterator = buffer[Symbol.asyncIterator]();

      // Add a prompt so iterator can yield
      buffer.addPrompt("test", "1");

      // Manually call return()
      await iterator.return?.();

      expect(buffer.getState()).toBe("aborted");
    });

    it("should transition to 'aborted' when dispose() is called while active", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const iterator = buffer[Symbol.asyncIterator]();

      buffer.dispose();

      expect(buffer.getState()).toBe("aborted");
    });

    it("should transition to 'aborted' when dispose() is called without iterator started", () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      buffer.dispose();

      expect(buffer.getState()).toBe("aborted");
    });
  });

  describe("State Transitions on Termination", () => {
    it("should transition to 'terminated' when onYield throws", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw new Error("onYield error");
        },
      });

      const iterator = buffer[Symbol.asyncIterator]();
      buffer.addPrompt("test", "1");

      try {
        await iterator.next();
      } catch (error) {
        // Expected error
      }

      expect(buffer.getState()).toBe("terminated");
    });

    it("should transition to 'terminated' when generator.throw() is called", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const iterator = buffer[Symbol.asyncIterator]();
      buffer.addPrompt("test", "1");

      try {
        await iterator.throw?.(new Error("Injected error"));
      } catch (error) {
        // Expected error
      }

      expect(buffer.getState()).toBe("terminated");
    });
  });

  describe("Operations Blocked in Non-Active States", () => {
    describe("After abort", () => {
      it("should throw PromptBufferStateError when addPrompt() called after abort", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.return?.();

        expect(() => {
          buffer.addPrompt("test", "1");
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when addPrompts() called after abort", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.return?.();

        expect(() => {
          buffer.addPrompts([{ prompt: "test", id: "1" }]);
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when onDataAvailable() called after abort", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.return?.();

        expect(() => {
          buffer.onDataAvailable();
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when restoreLastYield() called after abort", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.return?.();

        expect(() => {
          buffer.restoreLastYield();
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when [Symbol.asyncIterator]() called after abort", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.return?.();

        expect(() => {
          buffer[Symbol.asyncIterator]();
        }).toThrow(PromptBufferStateError);
      });
    });

    describe("After termination", () => {
      it("should throw PromptBufferStateError when addPrompt() called after termination", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
          onYield: () => {
            throw new Error("Terminate");
          },
        });

        const iterator = buffer[Symbol.asyncIterator]();
        buffer.addPrompt("test", "1");

        try {
          await iterator.next();
        } catch (error) {
          // Expected
        }

        expect(() => {
          buffer.addPrompt("test2", "2");
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when addPrompts() called after termination", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
          onYield: () => {
            throw new Error("Terminate");
          },
        });

        const iterator = buffer[Symbol.asyncIterator]();
        buffer.addPrompt("test", "1");

        try {
          await iterator.next();
        } catch (error) {
          // Expected
        }

        expect(() => {
          buffer.addPrompts([{ prompt: "test2", id: "2" }]);
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when onDataAvailable() called after termination", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
          onYield: () => {
            throw new Error("Terminate");
          },
        });

        const iterator = buffer[Symbol.asyncIterator]();
        buffer.addPrompt("test", "1");

        try {
          await iterator.next();
        } catch (error) {
          // Expected
        }

        expect(() => {
          buffer.onDataAvailable();
        }).toThrow(PromptBufferStateError);
      });

      it("should throw PromptBufferStateError when restoreLastYield() called after termination", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
          onYield: () => {
            throw new Error("Terminate");
          },
        });

        const iterator = buffer[Symbol.asyncIterator]();
        buffer.addPrompt("test", "1");

        try {
          await iterator.next();
        } catch (error) {
          // Expected
        }

        expect(() => {
          buffer.restoreLastYield();
        }).toThrow(PromptBufferStateError);
      });
    });
  });

  describe("Cleanup Verification", () => {
    it("should resolve onCleanupComplete() after abort", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const controller = new AbortController();
      const iterator = buffer[Symbol.asyncIterator](controller.signal);

      const cleanupPromise = buffer.onCleanupComplete();

      controller.abort();

      await expect(cleanupPromise).resolves.toBeDefined();
    });

    it("should resolve onCleanupComplete() after termination", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw new Error("Terminate");
        },
      });

      const iterator = buffer[Symbol.asyncIterator]();
      const cleanupPromise = buffer.onCleanupComplete();

      buffer.addPrompt("test", "1");

      try {
        await iterator.next();
      } catch (error) {
        // Expected
      }

      await expect(cleanupPromise).resolves.toBeDefined();
    });

    it("should be idempotent - dispose() can be called multiple times", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      buffer[Symbol.asyncIterator]();

      buffer.dispose();
      buffer.dispose();
      buffer.dispose();

      expect(buffer.getState()).toBe("aborted");
    });

    it("should allow clearBuffer() after abort", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
      });

      buffer.addPrompt("test1", "1");
      buffer.addPrompt("test2", "2");

      const iterator = buffer[Symbol.asyncIterator]();
      await iterator.return?.();

      expect(() => {
        buffer.clearBuffer();
      }).not.toThrow();
    });

    it("should allow clearBuffer() after termination", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw new Error("Terminate");
        },
      });

      buffer.addPrompt("test1", "1");
      const iterator = buffer[Symbol.asyncIterator]();

      try {
        await iterator.next();
      } catch (error) {
        // Expected
      }

      expect(() => {
        buffer.clearBuffer();
      }).not.toThrow();
    });
  });

  describe("Works with both BatchedPromptBuffer and SerialPromptBuffer", () => {
    it("should handle lifecycle correctly for SerialPromptBuffer", async () => {
      const buffer = new SerialPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
      });

      expect(buffer.getState()).toBe("active");

      const iterator = buffer[Symbol.asyncIterator]();
      await iterator.return?.();

      expect(buffer.getState()).toBe("aborted");
    });

    it("should block operations after abort for SerialPromptBuffer", async () => {
      const buffer = new SerialPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 1000,
        maxBufferLength: 100,
      });

      const iterator = buffer[Symbol.asyncIterator]();
      await iterator.return?.();

      expect(() => {
        buffer.addPrompt("test", "1");
      }).toThrow(PromptBufferStateError);
    });
  });
});
