# Instructions for code-specialist (Cycle 2)

**Spec Path**: plan/prompt-buffer/specs/A1-spec-prompt-buffer.md
**Issue Directory**: plan/tl-A1-prompt-buffer
**Cycle**: 2

**Focus Areas**:

- Implement AbstractPromptBuffer, BatchedPromptBuffer, and SerialPromptBuffer classes to make all 110 failing tests pass
- Follow critical patterns from spec: resolve-based promise pattern, single-location buffer mutation, synchronous yield processing
- Ensure concurrent safety for 15 concurrent addPrompt() calls
- Implement proper lifecycle management with abort/termination state transitions
- All tests must pass - zero skipped tests allowed

Implement working code against spec.