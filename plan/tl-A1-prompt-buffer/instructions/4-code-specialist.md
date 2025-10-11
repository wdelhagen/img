# Instructions for code-specialist (Cycle 4)

**Spec Path**: plan/prompt-buffer/specs/A1-spec-prompt-buffer.md
**Issue Directory**: plan/tl-A1-prompt-buffer
**Cycle**: 4

**CRITICAL FIXES REQUIRED** (from code-reviewer Cycle 3):

**Fix 1: Replace manual promise construction with Promise.withResolvers() API**
- Location 1: AbstractPromptBuffer.ts lines 107-112 (constructor cleanupCompletePromise)
- Location 2: AbstractPromptBuffer.ts lines 128-133 (_resetDataReadyPromise method)
- Spec Reference: Design lines 60-62, 520-524 show exact required pattern

**Fix 2: Remove premature state transitions - let performCleanup() handle all state changes**
- Location 1: dispose() method (lines 324-331) - remove state transition
- Location 2: Pre-aborted signal handling (lines 367-373) - remove state transition
- Location 3: Abort listener (lines 383-391) - remove state transition
- Location 4: Iterator wrapper .return() (lines 413-419) - remove state transition

**Requirements:**
- All 147 tests must still pass after fixes
- Follow spec exactly: "All abort transitions go through performCleanup()"
- Use exact Promise.withResolvers() API as shown in spec

Fix critical spec violations while maintaining full functionality.