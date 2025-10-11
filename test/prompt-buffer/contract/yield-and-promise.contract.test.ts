import { BatchedPromptBuffer } from "../../../src/prompt-buffer/BatchedPromptBuffer";
import { SerialPromptBuffer } from "../../../src/prompt-buffer/SerialPromptBuffer";
import { PromptBufferAbortError } from "../../../src/prompt-buffer/errors";

describe("Yield Processing and Promise Coordination Contract", () => {
  describe("Yield Processing - onYield callback throws", () => {
    it("should leave buffer unchanged when onYield throws", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw new Error("onYield error");
        },
      });

      buffer.addPrompt("test1", "1");
      buffer.addPrompt("test2", "2");

      const contentsBefore = buffer.getBufferContents();

      const iterator = buffer[Symbol.asyncIterator]();

      try {
        await iterator.next();
        fail("Should have thrown");
      } catch (error) {
        // Expected
      }

      const contentsAfter = buffer.getBufferContents();

      // Buffer should be unchanged
      expect(contentsAfter).toEqual(contentsBefore);
    });

    it("should propagate error to iterator consumer", async () => {
      const testError = new Error("onYield test error");
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw testError;
        },
      });

      buffer.addPrompt("test", "1");

      const iterator = buffer[Symbol.asyncIterator]();

      await expect(iterator.next()).rejects.toThrow("onYield test error");
    });

    it("should transition state to 'terminated'", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw new Error("onYield error");
        },
      });

      buffer.addPrompt("test", "1");

      const iterator = buffer[Symbol.asyncIterator]();

      try {
        await iterator.next();
      } catch (error) {
        // Expected
      }

      expect(buffer.getState()).toBe("terminated");
    });
  });

  describe("Yield Processing - Multiple yields in sequence", () => {
    it("should succeed first two yields with buffer mutations, fail third with buffer unchanged", async () => {
      let yieldCount = 0;

      const buffer = new SerialPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        onYield: () => {
          yieldCount++;
          if (yieldCount === 3) {
            throw new Error("Third yield fails");
          }
        },
      });

      buffer.addPrompt("prompt1", "1");
      buffer.addPrompt("prompt2", "2");
      buffer.addPrompt("prompt3", "3");
      buffer.addPrompt("prompt4", "4");

      const iterator = buffer[Symbol.asyncIterator]();

      // First yield should succeed
      const result1 = await iterator.next();
      expect(result1.done).toBe(false);
      expect(buffer.getBufferLength()).toBe(3); // One consumed

      // Second yield should succeed
      const result2 = await iterator.next();
      expect(result2.done).toBe(false);
      expect(buffer.getBufferLength()).toBe(2); // Two consumed

      // Third yield should fail
      const lengthBeforeThird = buffer.getBufferLength();
      try {
        await iterator.next();
        fail("Should have thrown");
      } catch (error) {
        expect((error as Error).message).toContain("Third yield fails");
      }

      // Buffer should be unchanged after failed third yield
      expect(buffer.getBufferLength()).toBe(lengthBeforeThird);
    });
  });

  describe("Yield Processing - AbortSignal fires during synchronous yield processing", () => {
    it("should complete synchronous processing then transition to aborted", async () => {
      let processingComplete = false;

      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => {
          // Simulate some synchronous work
          for (let i = 0; i < 1000; i++) {
            Math.sqrt(i);
          }
          processingComplete = true;
          return s;
        },
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const controller = new AbortController();
      const iterator = buffer[Symbol.asyncIterator](controller.signal);

      buffer.addPrompt("test", "1");

      // Start yielding
      const nextPromise = iterator.next();

      // Abort immediately (may fire during synchronous processing)
      controller.abort();

      await nextPromise.catch(() => {}); // May complete or abort

      // Processing should have completed
      expect(processingComplete).toBe(true);

      // State should be aborted
      expect(buffer.getState()).toBe("aborted");
    });
  });

  describe("Promise Coordination - onDataAvailable()", () => {
    it("should keep promise pending when called before prompts added", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const dataPromise = buffer.onDataAvailable();

      // Promise should be pending
      let resolved = false;
      dataPromise.then(() => {
        resolved = true;
      });

      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(resolved).toBe(false);

      // Now add a prompt
      buffer.addPrompt("test", "1");

      // Promise should resolve
      await expect(dataPromise).resolves.toBeUndefined();
    });

    it("should resolve immediately when called after prompts exist", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      buffer.addPrompt("test", "1");

      const dataPromise = buffer.onDataAvailable();

      // Should resolve immediately
      await expect(dataPromise).resolves.toBeUndefined();
    });

    it("should reject when called after abort", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const iterator = buffer[Symbol.asyncIterator]();
      await iterator.return?.();

      await new Promise((resolve) => setTimeout(resolve, 50)); // Wait for cleanup

      expect(() => {
        buffer.onDataAvailable();
      }).toThrow(); // Should throw PromptBufferStateError
    });

    it("should resolve all concurrent callers simultaneously", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      // Multiple concurrent calls
      const promise1 = buffer.onDataAvailable();
      const promise2 = buffer.onDataAvailable();
      const promise3 = buffer.onDataAvailable();

      // Add prompt to resolve all
      buffer.addPrompt("test", "1");

      // All should resolve
      await expect(Promise.all([promise1, promise2, promise3])).resolves.toBeDefined();
    });
  });

  describe("Promise Coordination - Pending promise cleanup", () => {
    it("should settle pending onDataAvailable() on abort with PromptBufferAbortError", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const controller = new AbortController();
      const iterator = buffer[Symbol.asyncIterator](controller.signal);

      const dataPromise = buffer.onDataAvailable();

      controller.abort();

      await expect(dataPromise).rejects.toThrow(PromptBufferAbortError);
    });

    it("should settle pending next() calls on abort", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
      });

      const controller = new AbortController();
      const iterator = buffer[Symbol.asyncIterator](controller.signal);

      const nextPromise = iterator.next();

      controller.abort();

      const result = await nextPromise;
      expect(result.done).toBe(true);
    });

    it("should settle pending next() calls on termination", async () => {
      const buffer = new BatchedPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        separator: "\n",
        onYield: () => {
          throw new Error("Terminate");
        },
      });

      const iterator = buffer[Symbol.asyncIterator]();
      buffer.addPrompt("test", "1");

      await expect(iterator.next()).rejects.toThrow("Terminate");
    });
  });

  describe("Works with both BatchedPromptBuffer and SerialPromptBuffer", () => {
    it("should handle onYield errors for SerialPromptBuffer", async () => {
      const buffer = new SerialPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
        onYield: () => {
          throw new Error("SerialPromptBuffer onYield error");
        },
      });

      buffer.addPrompt("test", "1");
      const iterator = buffer[Symbol.asyncIterator]();

      await expect(iterator.next()).rejects.toThrow("SerialPromptBuffer onYield error");
      expect(buffer.getState()).toBe("terminated");
    });

    it("should handle promise coordination for SerialPromptBuffer", async () => {
      const buffer = new SerialPromptBuffer({
        formatOutput: (s) => s,
        maxOutputLength: 10000,
        maxBufferLength: 100,
      });

      const dataPromise = buffer.onDataAvailable();

      buffer.addPrompt("test", "1");

      await expect(dataPromise).resolves.toBeUndefined();
    });
  });
});
