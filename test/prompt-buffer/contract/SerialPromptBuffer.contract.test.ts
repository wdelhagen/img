import { SerialPromptBuffer } from "../../../src/prompt-buffer/SerialPromptBuffer";

describe("SerialPromptBuffer Contract", () => {
  describe("Constructor", () => {
    it("should exist and be instantiable with valid config", () => {
      const buffer = new SerialPromptBuffer({
        formatOutput: (s) => ({ content: s }),
        maxOutputLength: 1000,
        maxBufferLength: 100,
      });

      expect(buffer).toBeInstanceOf(SerialPromptBuffer);
    });

    it("should accept generic type parameter", () => {
      type CustomMessage = { text: string; id: number };

      const buffer = new SerialPromptBuffer<CustomMessage>({
        formatOutput: (content: string): CustomMessage => ({
          text: content,
          id: Math.random(),
        }),
        maxOutputLength: 1000,
        maxBufferLength: 100,
      });

      expect(buffer).toBeInstanceOf(SerialPromptBuffer);
    });

    it("should not require separator parameter", () => {
      expect(() => {
        new SerialPromptBuffer({
          formatOutput: (s: string) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
        });
      }).not.toThrow();
    });

    it("should ignore separator parameter if provided", () => {
      expect(() => {
        new SerialPromptBuffer({
          formatOutput: (s: string) => s,
          maxOutputLength: 1000,
          maxBufferLength: 100,
          separator: "\n", // SerialPromptBuffer ignores this
        } as any);
      }).not.toThrow();
    });
  });
});
