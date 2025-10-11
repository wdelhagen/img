import {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferOutputLimitError,
  PromptBufferStateError,
  PromptBufferAbortError,
} from "../../../src/prompt-buffer/errors";

describe("Error Classes", () => {
  describe("PromptBufferValidationError", () => {
    it("should accept errors array in constructor", () => {
      const errors = ["error1", "error2"];
      const error = new PromptBufferValidationError(errors);
      expect(error.errors).toEqual(errors);
    });

    it("should include all errors in message", () => {
      const errors = ["formatOutput must be function", "maxOutputLength must be positive number"];
      const error = new PromptBufferValidationError(errors);
      expect(error.message).toContain("formatOutput must be function");
      expect(error.message).toContain("maxOutputLength must be positive number");
    });

    it("should expose errors property containing original array", () => {
      const errors = ["error1", "error2", "error3"];
      const error = new PromptBufferValidationError(errors);
      expect(error.errors).toBe(errors);
      expect(error.errors.length).toBe(3);
    });

    it("should have name property as 'PromptBufferValidationError'", () => {
      const error = new PromptBufferValidationError(["test error"]);
      expect(error.name).toBe("PromptBufferValidationError");
    });

    it("should be instanceof Error", () => {
      const error = new PromptBufferValidationError(["test"]);
      expect(error).toBeInstanceOf(Error);
    });

    it("should be instanceof PromptBufferValidationError", () => {
      const error = new PromptBufferValidationError(["test"]);
      expect(error).toBeInstanceOf(PromptBufferValidationError);
    });
  });

  describe("PromptBufferCapacityError", () => {
    it("should accept currentLength and maxBufferLength in constructor", () => {
      const error = new PromptBufferCapacityError(150, 100);
      expect(error.currentLength).toBe(150);
      expect(error.maxBufferLength).toBe(100);
    });

    it("should include both values in message", () => {
      const error = new PromptBufferCapacityError(150, 100);
      expect(error.message).toContain("150");
      expect(error.message).toContain("100");
    });

    it("should have currentLength property accessible", () => {
      const error = new PromptBufferCapacityError(75, 50);
      expect(error.currentLength).toBe(75);
    });

    it("should have maxBufferLength property accessible", () => {
      const error = new PromptBufferCapacityError(75, 50);
      expect(error.maxBufferLength).toBe(50);
    });

    it("should have name property as 'PromptBufferCapacityError'", () => {
      const error = new PromptBufferCapacityError(10, 5);
      expect(error.name).toBe("PromptBufferCapacityError");
    });

    it("should be instanceof Error", () => {
      const error = new PromptBufferCapacityError(10, 5);
      expect(error).toBeInstanceOf(Error);
    });

    it("should be instanceof PromptBufferCapacityError", () => {
      const error = new PromptBufferCapacityError(10, 5);
      expect(error).toBeInstanceOf(PromptBufferCapacityError);
    });
  });

  describe("PromptBufferOutputLimitError", () => {
    it("should accept attemptedLength and maxOutputLength in constructor", () => {
      const error = new PromptBufferOutputLimitError(50000, 40000);
      expect(error.attemptedLength).toBe(50000);
      expect(error.maxOutputLength).toBe(40000);
    });

    it("should include both values in message", () => {
      const error = new PromptBufferOutputLimitError(50000, 40000);
      expect(error.message).toContain("50000");
      expect(error.message).toContain("40000");
    });

    it("should have attemptedLength property accessible", () => {
      const error = new PromptBufferOutputLimitError(5000, 4000);
      expect(error.attemptedLength).toBe(5000);
    });

    it("should have maxOutputLength property accessible", () => {
      const error = new PromptBufferOutputLimitError(5000, 4000);
      expect(error.maxOutputLength).toBe(4000);
    });

    it("should have name property as 'PromptBufferOutputLimitError'", () => {
      const error = new PromptBufferOutputLimitError(100, 50);
      expect(error.name).toBe("PromptBufferOutputLimitError");
    });

    it("should be instanceof Error", () => {
      const error = new PromptBufferOutputLimitError(100, 50);
      expect(error).toBeInstanceOf(Error);
    });

    it("should be instanceof PromptBufferOutputLimitError", () => {
      const error = new PromptBufferOutputLimitError(100, 50);
      expect(error).toBeInstanceOf(PromptBufferOutputLimitError);
    });
  });

  describe("PromptBufferStateError", () => {
    it("should accept state and message in constructor", () => {
      const error = new PromptBufferStateError("aborted", "Cannot add prompt");
      expect(error.state).toBe("aborted");
      expect(error.message).toContain("Cannot add prompt");
    });

    it("should include state in message", () => {
      const error = new PromptBufferStateError("terminated", "Operation blocked");
      expect(error.message).toContain("terminated");
    });

    it("should include custom message in message", () => {
      const customMsg = "Iterator already started";
      const error = new PromptBufferStateError("active", customMsg);
      expect(error.message).toContain(customMsg);
    });

    it("should have state property accessible", () => {
      const error = new PromptBufferStateError("aborted", "test");
      expect(error.state).toBe("aborted");
    });

    it("should support all three state values", () => {
      const error1 = new PromptBufferStateError("active", "test");
      const error2 = new PromptBufferStateError("aborted", "test");
      const error3 = new PromptBufferStateError("terminated", "test");

      expect(error1.state).toBe("active");
      expect(error2.state).toBe("aborted");
      expect(error3.state).toBe("terminated");
    });

    it("should have name property as 'PromptBufferStateError'", () => {
      const error = new PromptBufferStateError("active", "test");
      expect(error.name).toBe("PromptBufferStateError");
    });

    it("should be instanceof Error", () => {
      const error = new PromptBufferStateError("active", "test");
      expect(error).toBeInstanceOf(Error);
    });

    it("should be instanceof PromptBufferStateError", () => {
      const error = new PromptBufferStateError("active", "test");
      expect(error).toBeInstanceOf(PromptBufferStateError);
    });
  });

  describe("PromptBufferAbortError", () => {
    it("should accept optional reason in constructor", () => {
      const reason = "User cancelled";
      const error = new PromptBufferAbortError(reason);
      expect(error.reason).toBe(reason);
    });

    it("should handle undefined reason", () => {
      const error = new PromptBufferAbortError();
      expect(error.reason).toBeUndefined();
    });

    it("should include reason in message when provided", () => {
      const reason = "Timeout exceeded";
      const error = new PromptBufferAbortError(reason);
      expect(error.message).toContain(reason);
    });

    it("should include 'no reason provided' in message when reason is undefined", () => {
      const error = new PromptBufferAbortError();
      expect(error.message).toContain("no reason provided");
    });

    it("should have reason property accessible", () => {
      const reason = { code: 'TIMEOUT', details: 'Request timed out' };
      const error = new PromptBufferAbortError(reason);
      expect(error.reason).toEqual(reason);
    });

    it("should support complex reason objects", () => {
      const reason = { code: 'USER_CANCEL', timestamp: Date.now() };
      const error = new PromptBufferAbortError(reason);
      expect(error.reason).toBe(reason);
    });

    it("should have name property as 'PromptBufferAbortError'", () => {
      const error = new PromptBufferAbortError("test");
      expect(error.name).toBe("PromptBufferAbortError");
    });

    it("should be instanceof Error", () => {
      const error = new PromptBufferAbortError();
      expect(error).toBeInstanceOf(Error);
    });

    it("should be instanceof PromptBufferAbortError", () => {
      const error = new PromptBufferAbortError();
      expect(error).toBeInstanceOf(PromptBufferAbortError);
    });
  });
});
