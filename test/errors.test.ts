/**
 * Tests for PromptBuffer error classes
 * Validates error metadata and structure
 */

import {
  PromptBufferValidationError,
  PromptBufferCapacityError,
  PromptBufferOutputLimitError,
  PromptBufferStateError,
  PromptBufferAbortError
} from '../src/errors';

describe('PromptBuffer Error Classes', () => {
  describe('PromptBufferValidationError', () => {
    it('should create error with validation messages', () => {
      const errors = ['Field A is invalid', 'Field B is required'];
      const error = new PromptBufferValidationError(errors);

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('PromptBufferValidationError');
      expect(error.message).toBe('Validation failed: Field A is invalid; Field B is required');
      expect(error.errors).toEqual(errors);
    });

    it('should handle single error', () => {
      const error = new PromptBufferValidationError(['Single error']);

      expect(error.message).toBe('Validation failed: Single error');
      expect(error.errors).toEqual(['Single error']);
    });

    it('should handle empty errors array', () => {
      const error = new PromptBufferValidationError([]);

      expect(error.message).toBe('Validation failed: ');
      expect(error.errors).toEqual([]);
    });
  });

  describe('PromptBufferCapacityError', () => {
    it('should create error with capacity metadata', () => {
      const error = new PromptBufferCapacityError(15, 10);

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('PromptBufferCapacityError');
      expect(error.message).toBe('Buffer capacity exceeded: attempting 15 items, maximum is 10');
      expect(error.currentLength).toBe(15);
      expect(error.maxBufferLength).toBe(10);
    });

    it('should have readonly metadata properties', () => {
      const error = new PromptBufferCapacityError(5, 3);

      // Properties should be defined and accessible
      expect(error.currentLength).toBe(5);
      expect(error.maxBufferLength).toBe(3);

      // Properties should be on the object (readonly is compile-time only)
      expect(Object.hasOwnProperty.call(error, 'currentLength')).toBe(true);
      expect(Object.hasOwnProperty.call(error, 'maxBufferLength')).toBe(true);
    });
  });

  describe('PromptBufferOutputLimitError', () => {
    it('should create error with output limit metadata', () => {
      const error = new PromptBufferOutputLimitError(150, 100);

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('PromptBufferOutputLimitError');
      expect(error.message).toBe('Output length limit exceeded: attempting 150 characters, maximum is 100');
      expect(error.attemptedLength).toBe(150);
      expect(error.maxOutputLength).toBe(100);
    });
  });

  describe('PromptBufferStateError', () => {
    it('should create error with state metadata', () => {
      const error = new PromptBufferStateError('aborted');

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('PromptBufferStateError');
      expect(error.message).toBe('Operation not allowed in aborted state');
      expect(error.state).toBe('aborted');
    });

    it('should accept custom message', () => {
      const error = new PromptBufferStateError('terminated', 'Custom error message');

      expect(error.message).toBe('Custom error message');
      expect(error.state).toBe('terminated');
    });

    it('should handle all state values', () => {
      const states: Array<'active' | 'aborted' | 'terminated'> = ['active', 'aborted', 'terminated'];

      states.forEach(state => {
        const error = new PromptBufferStateError(state);
        expect(error.state).toBe(state);
        expect(error.message).toContain(state);
      });
    });
  });

  describe('PromptBufferAbortError', () => {
    it('should create error without reason', () => {
      const error = new PromptBufferAbortError();

      expect(error).toBeInstanceOf(Error);
      expect(error.name).toBe('PromptBufferAbortError');
      expect(error.message).toBe('PromptBuffer was aborted');
      expect(error.reason).toBeUndefined();
    });

    it('should create error with reason', () => {
      const reason = 'User cancelled operation';
      const error = new PromptBufferAbortError(reason);

      expect(error.message).toBe('PromptBuffer was aborted');
      expect(error.reason).toBe(reason);
    });

    it('should handle complex reason objects', () => {
      const reason = { code: 'USER_CANCEL', timestamp: Date.now() };
      const error = new PromptBufferAbortError(reason);

      expect(error.reason).toEqual(reason);
    });

    it('should handle null and undefined reasons', () => {
      const errorWithNull = new PromptBufferAbortError(null);
      expect(errorWithNull.reason).toBeNull();

      const errorWithUndefined = new PromptBufferAbortError(undefined);
      expect(errorWithUndefined.reason).toBeUndefined();
    });
  });

  describe('Error inheritance', () => {
    it('should all inherit from Error', () => {
      const errors = [
        new PromptBufferValidationError(['test']),
        new PromptBufferCapacityError(5, 3),
        new PromptBufferOutputLimitError(100, 50),
        new PromptBufferStateError('active'),
        new PromptBufferAbortError('test')
      ];

      errors.forEach(error => {
        expect(error).toBeInstanceOf(Error);
        expect(error.stack).toBeDefined();
      });
    });

    it('should have correct error names for instanceof checks', () => {
      expect(new PromptBufferValidationError([])).toBeInstanceOf(PromptBufferValidationError);
      expect(new PromptBufferCapacityError(1, 1)).toBeInstanceOf(PromptBufferCapacityError);
      expect(new PromptBufferOutputLimitError(1, 1)).toBeInstanceOf(PromptBufferOutputLimitError);
      expect(new PromptBufferStateError('active')).toBeInstanceOf(PromptBufferStateError);
      expect(new PromptBufferAbortError()).toBeInstanceOf(PromptBufferAbortError);
    });
  });
});