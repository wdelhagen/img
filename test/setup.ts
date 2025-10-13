/**
 * Jest setup file for PromptBuffer tests
 */

// Extend Jest matchers for better testing experience
declare global {
  namespace jest {
    interface Matchers<R> {
      toBeInState(expectedState: import('../src/types').PromptBufferState): R;
      toHaveErrorMetadata(expectedMetadata: Record<string, any>): R;
    }
  }
}

// Custom matcher to check PromptBuffer state
expect.extend({
  toBeInState(received: any, expectedState: string) {
    const actualState = received.getState();
    const pass = actualState === expectedState;

    if (pass) {
      return {
        message: () => `Expected PromptBuffer NOT to be in state ${expectedState}`,
        pass: true,
      };
    } else {
      return {
        message: () => `Expected PromptBuffer to be in state ${expectedState}, but was ${actualState}`,
        pass: false,
      };
    }
  },

  toHaveErrorMetadata(received: Error, expectedMetadata: Record<string, any>) {
    const missingProps = [];
    const wrongValues = [];

    for (const [key, expectedValue] of Object.entries(expectedMetadata)) {
      if (!(key in received)) {
        missingProps.push(key);
      } else {
        const actualValue = (received as any)[key];
        if (actualValue !== expectedValue) {
          wrongValues.push(`${key}: expected ${expectedValue}, got ${actualValue}`);
        }
      }
    }

    const pass = missingProps.length === 0 && wrongValues.length === 0;

    if (pass) {
      return {
        message: () => `Expected error NOT to have metadata ${JSON.stringify(expectedMetadata)}`,
        pass: true,
      };
    } else {
      const issues = [...missingProps.map(p => `missing ${p}`), ...wrongValues];
      return {
        message: () => `Expected error to have metadata ${JSON.stringify(expectedMetadata)}, but: ${issues.join(', ')}`,
        pass: false,
      };
    }
  },
});

// Increase test timeout for concurrent operations
jest.setTimeout(10000);