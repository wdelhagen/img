import { BatchedPromptBuffer } from "../../../src/prompt-buffer/BatchedPromptBuffer";
import { SerialPromptBuffer } from "../../../src/prompt-buffer/SerialPromptBuffer";
import {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferOutputLimitError,
  PromptBufferStateError,
} from "../../../src/prompt-buffer/errors";

describe("Yield Recovery and Batch Operations Contract", () => {
  describe("Yield Recovery - restoreLastYield()", () => {
    describe("BatchedPromptBuffer - restore batch", () => {
      it("should restore all 3 PromptBufferItems to front in original order", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("p1", "1");
        buffer.addPrompt("p2", "2");
        buffer.addPrompt("p3", "3");

        const iterator = buffer[Symbol.asyncIterator]();

        // Yield the batch
        await iterator.next();

        // Buffer should be empty after yield
        expect(buffer.getBufferLength()).toBe(0);

        // Restore
        const result = buffer.restoreLastYield();
        expect(result).toBe(true);

        // All 3 items should be back
        expect(buffer.getBufferLength()).toBe(3);

        const contents = buffer.getBufferContents();
        expect(contents[0].id).toBe("1");
        expect(contents[1].id).toBe("2");
        expect(contents[2].id).toBe("3");
      });

      it("should return true when called", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("p1", "1");
        buffer.addPrompt("p2", "2");
        buffer.addPrompt("p3", "3");

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.next();

        const result = buffer.restoreLastYield();
        expect(result).toBe(true);
      });

      it("should deliver restored items first on next yield", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("original1", "1");
        buffer.addPrompt("original2", "2");

        const iterator = buffer[Symbol.asyncIterator]();
        const firstYield = await iterator.next();

        // Restore and add new prompts
        buffer.restoreLastYield();
        buffer.addPrompt("new1", "3");

        const secondYield = await iterator.next();

        // Second yield should contain restored items first
        expect(secondYield.value).toContain("original1");
        expect(secondYield.value).toContain("original2");
        expect(secondYield.value).toContain("new1");
      });
    });

    describe("SerialPromptBuffer - restore single", () => {
      it("should restore single PromptBufferItem to front", async () => {
        const buffer = new SerialPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
        });

        buffer.addPrompt("test", "1");
        buffer.addPrompt("next", "2");

        const iterator = buffer[Symbol.asyncIterator]();

        // Yield first item
        await iterator.next();

        expect(buffer.getBufferLength()).toBe(1); // One left

        // Restore
        const result = buffer.restoreLastYield();
        expect(result).toBe(true);

        expect(buffer.getBufferLength()).toBe(2); // Both present

        const contents = buffer.getBufferContents();
        expect(contents[0].id).toBe("1"); // Restored at front
        expect(contents[1].id).toBe("2");
      });

      it("should return true when called", async () => {
        const buffer = new SerialPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
        });

        buffer.addPrompt("test", "1");

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.next();

        const result = buffer.restoreLastYield();
        expect(result).toBe(true);
      });
    });

    describe("Idempotent restoration", () => {
      it("should return true on first call (restores)", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("test", "1");

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.next();

        const result1 = buffer.restoreLastYield();
        expect(result1).toBe(true);
      });

      it("should return true on second call (already in buffer, no duplication)", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("test", "1");

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.next();

        buffer.restoreLastYield();
        const result2 = buffer.restoreLastYield();

        expect(result2).toBe(true);
        expect(buffer.getBufferLength()).toBe(1); // No duplication
      });
    });

    describe("Cache persists across yields", () => {
      it("should restore only most recent yield (batch B, not batch A)", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        // Yield batch A
        buffer.addPrompt("A1", "1");
        buffer.addPrompt("A2", "2");

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.next();

        // Yield batch B
        buffer.addPrompt("B1", "3");
        buffer.addPrompt("B2", "4");
        await iterator.next();

        // Restore - should only restore batch B
        buffer.restoreLastYield();

        const contents = buffer.getBufferContents();
        expect(contents.length).toBe(2);
        expect(contents[0].id).toBe("3"); // B1
        expect(contents[1].id).toBe("4"); // B2
      });
    });

    describe("Before any yields", () => {
      it("should return false when called before any yields", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const result = buffer.restoreLastYield();
        expect(result).toBe(false);
      });
    });

    describe("After abort", () => {
      it("should throw PromptBufferStateError", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("test", "1");

        const iterator = buffer[Symbol.asyncIterator]();
        await iterator.next();
        await iterator.return?.();

        expect(() => {
          buffer.restoreLastYield();
        }).toThrow(PromptBufferStateError);
      });
    });

    describe("After termination", () => {
      it("should throw PromptBufferStateError", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
          onYield: () => {
            throw new Error("Terminate");
          },
        });

        buffer.addPrompt("test", "1");

        const iterator = buffer[Symbol.asyncIterator]();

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

  describe("Batch Add Operations - addPrompts()", () => {
    describe("Atomic validation", () => {
      it("should leave buffer unchanged on validation failure", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompt("existing", "0");

        try {
          buffer.addPrompts([
            { prompt: "valid1", id: "1" },
            { prompt: "valid2", id: "2" },
            { prompt: "", id: "3" }, // Invalid - empty
            { prompt: "valid4", id: "4" },
          ]);
          fail("Should have thrown");
        } catch (error) {
          // Expected
        }

        // Buffer should still only have "existing"
        expect(buffer.getBufferLength()).toBe(1);
        expect(buffer.getBufferContents()[0].id).toBe("0");
      });

      it("should not add any prompts from batch on failure", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const initialLength = buffer.getBufferLength();

        try {
          buffer.addPrompts([
            { prompt: "p1", id: "1" },
            { prompt: "  ", id: "2" }, // Invalid - whitespace only
          ]);
          fail("Should have thrown");
        } catch (error) {
          // Expected
        }

        expect(buffer.getBufferLength()).toBe(initialLength);
      });
    });

    describe("Capacity validation", () => {
      it("should throw PromptBufferCapacityError when batch exceeds maxBufferLength", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 10,
          separator: "\n",
        });

        expect(() => {
          buffer.addPrompts(
            Array.from({ length: 15 }, (_, i) => ({
              prompt: `p${i}`,
              id: String(i),
            }))
          );
        }).toThrow(PromptBufferCapacityError);
      });

      it("should leave buffer unchanged on capacity error", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 5,
          separator: "\n",
        });

        buffer.addPrompt("existing", "0");

        try {
          buffer.addPrompts(
            Array.from({ length: 10 }, (_, i) => ({
              prompt: `p${i}`,
              id: String(i),
            }))
          );
        } catch (error) {
          // Expected
        }

        expect(buffer.getBufferLength()).toBe(1);
      });
    });

    describe("Output limit validation - BatchedPromptBuffer", () => {
      it("should throw PromptBufferOutputLimitError when total concatenated length exceeds maxOutputLength", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 50,
          maxBufferLength: 100,
          separator: "\n",
        });

        expect(() => {
          buffer.addPrompts([
            { prompt: "a".repeat(30), id: "1" },
            { prompt: "b".repeat(30), id: "2" },
          ]);
        }).toThrow(PromptBufferOutputLimitError);
      });

      it("should leave buffer unchanged on output limit error", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 20,
          maxBufferLength: 100,
          separator: " ",
        });

        try {
          buffer.addPrompts([
            { prompt: "a".repeat(15), id: "1" },
            { prompt: "b".repeat(15), id: "2" },
          ]);
        } catch (error) {
          // Expected
        }

        expect(buffer.getBufferLength()).toBe(0);
      });
    });

    describe("Output limit validation - SerialPromptBuffer", () => {
      it("should throw PromptBufferOutputLimitError when one prompt exceeds maxOutputLength", () => {
        const buffer = new SerialPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 50,
          maxBufferLength: 100,
        });

        expect(() => {
          buffer.addPrompts([
            { prompt: "short", id: "1" },
            { prompt: "a".repeat(100), id: "2" }, // Exceeds limit
            { prompt: "also short", id: "3" },
          ]);
        }).toThrow(PromptBufferOutputLimitError);
      });

      it("should leave buffer unchanged on output limit error", () => {
        const buffer = new SerialPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 20,
          maxBufferLength: 100,
        });

        try {
          buffer.addPrompts([
            { prompt: "ok", id: "1" },
            { prompt: "x".repeat(50), id: "2" },
          ]);
        } catch (error) {
          // Expected
        }

        expect(buffer.getBufferLength()).toBe(0);
      });
    });

    describe("Empty array", () => {
      it("should throw PromptBufferValidationError for empty array", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n",
        });

        expect(() => {
          buffer.addPrompts([]);
        }).toThrow(PromptBufferValidationError);
      });
    });

    describe("Successful batch add", () => {
      it("should add all 10 prompts to buffer", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompts(
          Array.from({ length: 10 }, (_, i) => ({
            prompt: `prompt${i}`,
            id: String(i),
          }))
        );

        expect(buffer.getBufferLength()).toBe(10);
      });

      it("should preserve FIFO order", () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        buffer.addPrompts(
          Array.from({ length: 10 }, (_, i) => ({
            prompt: `prompt${i}`,
            id: String(i),
          }))
        );

        const contents = buffer.getBufferContents();
        for (let i = 0; i < 10; i++) {
          expect(contents[i].id).toBe(String(i));
        }
      });

      it("should resolve dataReadyPromise once (not 10 times)", async () => {
        const buffer = new BatchedPromptBuffer({
          formatOutput: (s) => s,
          maxOutputLength: 10000,
          maxBufferLength: 100,
          separator: "\n",
        });

        const dataPromise = buffer.onDataAvailable();

        buffer.addPrompts(
          Array.from({ length: 10 }, (_, i) => ({
            prompt: `prompt${i}`,
            id: String(i),
          }))
        );

        // Should resolve once
        await expect(dataPromise).resolves.toBeUndefined();
      });
    });

    describe("Called after abort", () => {
      it("should throw PromptBufferStateError", async () => {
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
    });
  });
});
