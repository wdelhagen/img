# Claude Code SDK Implementation Patterns

## Spike Test Results (2025-10-01)

**Test Locations:**
- `plan/claude-session/spike-sdk-session-id/` - session_id variations test
- `plan/claude-session/spike-sdk-uuid/` - UUID preservation test
- `plan/claude-session/spike-sdk-timing/` - Query initialization timing test
- Raw logs: `messages.log` in each spike directory
- Transcript files analyzed in `.claude/projects/-Users-willd-code-claude-chat/`

### session_id Field Behavior

**Tests Performed:**
1. Omitted session_id entirely
2. Empty string `""`
3. Null value
4. Placeholder string `"PLACEHOLDER"`
5. User-generated UUID

**Results:**
ALL tests received different SDK-generated UUIDs:
- Test 1 (omitted): `5df04c5d-c042-45a2-b791-f0603ed74656`
- Test 2 (empty): `e1b906f8-8e18-4402-b85e-c80faa016031`
- Test 3 (null): `f985c0f9-b514-47e2-a026-2b49b6b2e045`
- Test 4 (placeholder): `5043a8c9-6fcc-41c8-a3e3-9ba9df3d2ea6`
- Test 5 (UUID `2b39083f-9e3d-4177-8134-54cc963d9960`): `0c046604-5dac-4a0a-9aa9-5d533fdc0df1`

**Conclusion:** SDK completely ignores user-provided session_id and always generates its own.

### uuid Field Behavior

**Tests Performed:**
Yielded 3 messages with user-provided UUIDs:
- `f3ff7470-6cc0-4cd2-ae8e-77dba2796744`
- `06f7c2cc-29b7-401f-8a75-c8bc579b6e6c`
- `b691ae58-13c0-4fe8-b151-7da265f70b1c`

**Results:**
- SDK message stream: No reference to user UUIDs in any received message
- Transcript file (`.jsonl`): User messages preserve our UUID in `uuid` field
- Transcript file (`.jsonl`): Assistant messages reference user UUID in `parentUuid` field
- Example:
  - User message in transcript: `"uuid":"f3ff7470-6cc0-4cd2-ae8e-77dba2796744"`
  - Assistant message in transcript: `"parentUuid":"f3ff7470-6cc0-4cd2-ae8e-77dba2796744"`

**Conclusion:** UUIDs preserved in both user and assistant messages in transcript files for threading, but NOT accessible via SDK message stream. Useless for application-level correlation.

### Minimal Required Fields

**Working SDKUserMessage structure:**
```typescript
{
  type: 'user',
  message: { role: 'user', content: 'content here' }
  // session_id: OMIT - SDK generates its own
  // uuid: OMIT - not useful (only in transcripts)
  // parent_tool_use_id: OMIT - not needed
}
```

**Fields that can be omitted:**
- `session_id` - SDK ignores and generates its own
- `uuid` - Only preserved in transcript files
- `parent_tool_use_id` - SDK handles gracefully when omitted

### Design Implications

**For PromptBuffer SDKUserMessage generation:**
```typescript
// PromptBuffer yields minimal SDKUserMessage structure
{
  type: 'user',
  message: { role: 'user', content }
}
```

**For message correlation:**
- Cannot use UUID-based correlation (not in message stream)
- Must use timing-based correlation via onYield callback
- UserSentMessage with combinedMessageIds is the correct approach

### Query Initialization Timing

**Test Location:** `plan/claude-session/spike-sdk-timing/`

**Tests Performed:**
Measured timing between Query creation, message yield, and first response with varying delays:
- 0ms delay (3 iterations)
- 200ms delay (3 iterations)
- 1000ms delay (3 iterations)
- 2000ms delay (3 iterations)

**Results:**

| Delay | Avg Time to System Init | Avg Assistant Response (transcript) |
|-------|------------------------|-------------------------------------|
| 0ms   | ~1400ms                | ~3000ms                             |
| 200ms | ~830ms                 | ~3000ms                             |
| 1000ms| ~145ms                 | ~3000ms                             |
| 2000ms| ~30ms                  | ~3000ms                             |

**Key Findings:**

1. **SDK performs background initialization**: After Query is created but before first message is yielded, SDK does initialization work
2. **Delayed yield = faster system init**: Longer delay before yielding allows more initialization to complete, resulting in faster system init response
3. **Consistent assistant response time**: Assistant responses take ~3000ms regardless of yield timing (API processing time is constant)
4. **First response timing clarification**:
   - "First response" in SDK message stream = system init message
   - Actual assistant response timing only visible in transcript timestamps

**Design Implications:**

**Creating Query early (in constructor vs in start()):**
- ✅ **Benefit**: Faster system init message (~30ms vs ~1400ms)
- ❌ **No benefit**: Assistant response time unchanged (~3000ms - API processing)
- ✅ **Trade-off**: Already decided against ClaudeSession reuse (Terminated state is terminal)

**Recommendation:** Create Query in constructor to improve perceived startup time. Background initialization will occur during ClaudeSession construction, making first message yield nearly instant for system init.

## Research Findings

### Proof of Concept Evidence

**ClaudeSession yields incomplete SDKUserMessage objects:**
```javascript
// What proof-of-concept actually yields (claude-session.js:744-752)
{
  type: "user",
  message: {
    role: "user",
    content: content,
  },
}
```

**SDK TypeScript definitions require:**
```typescript
export type SDKUserMessage = SDKUserMessageContent & {
    uuid?: UUID;              // Optional
    session_id: string;       // Required - MISSING in proof-of-concept
};

type SDKUserMessageContent = {
    type: 'user';
    message: APIUserMessage;
    parent_tool_use_id: string | null;  // Required - MISSING in proof-of-concept
};
```

**Critical Finding**: Proof-of-concept works despite missing required fields (`session_id`, `parent_tool_use_id`). This proves SDK runtime is more permissive than TypeScript definitions suggest.

### SDK Runtime Behavior

**Confirmed through proof-of-concept evidence:**
- SDK accepts incomplete SDKUserMessage objects
- Missing `session_id` gets auto-generated by SDK
- Missing `parent_tool_use_id` gets handled gracefully (likely defaults to null)
- Runtime validation is less strict than compile-time TypeScript validation

**UUID handling - CONFIRMED VIA SPIKE:**
- TypeScript definition: `uuid?: UUID` (optional field)
- When uuid is missing: SDK auto-generates UUID
- When uuid is provided: SDK preserves in transcript files only (`.jsonl`)
- UUID purpose: Thread correlation in transcripts via `parentUuid` field
- **Critical finding:** UUIDs NOT accessible in SDK message stream (AsyncIterable messages)
- **Conclusion:** User-provided UUIDs are useless for application-level message correlation

## AsyncIterable<SDKUserMessage> Processing

**AsyncIterable Processing:**
- SDK calls `query.streamInput(prompt)` when prompt is AsyncIterable
- Each message is JSON.stringify'd and written to process: `JSON.stringify(message) + '\n'`
- Processing via `for await (const message of stream)` pattern

### SDKUserMessage Structure

```typescript
export type SDKUserMessage = SDKUserMessageContent & {
    uuid?: UUID;              // Optional UUID
    session_id: string;       // Required session identifier
};

type SDKUserMessageContent = {
    type: 'user';
    message: APIUserMessage;  // From @anthropic-ai/sdk MessageParam
    parent_tool_use_id: string | null;
};
```

**Required Fields:**
- `type: 'user'`
- `message: APIUserMessage`
- `parent_tool_use_id: string | null`
- `session_id: string`

**Optional Fields:**
- `uuid?: UUID`

### Session ID and Metadata Handling

1. **Session ID Generation - CONFIRMED VIA SPIKE**
   - SDK ALWAYS generates its own session_id (UUID format)
   - Ignores user-provided session_id completely (tested: omitted, empty string, null, placeholder, UUID)
   - Each session receives unique SDK-generated UUID
   - Appears in all SDKMessage types that extend SDKMessageBase
   - Used for session continuity and resumption

2. **Metadata Flow**
   - Session metadata flows through hook system
   - `SessionStart` hook provides: `session_id`, `transcript_path`, `cwd`
   - `SDKSystemMessage` contains full session context

### AsyncIterable Input Example

```javascript
// Streaming case - enables control requests
query({
  prompt: async function* () {
    yield {
      type: 'user',
      message: { role: 'user', content: 'Hello!' },
      parent_tool_use_id: null,
      session_id: 'session-123'
    };
  }(),
  options
})
```

### Control Requests

AsyncIterable required for control requests (`interrupt()`, `setPermissionMode()`, `setModel()`)

### Implementation Details

1. **Transport Layer**
   ```javascript
   // From SDK source
   async streamInput(stream) {
     try {
       for await (const message of stream) {
         if (this.abortController?.signal.aborted) break;
         await Promise.resolve(this.transport.write(JSON.stringify(message) + '\n'));
       }
       this.transport.endInput();
     } catch (error) {
       if (!(error instanceof AbortError)) throw error;
     }
   }
   ```

2. **Message Processing**
   - Each yielded message is JSON.stringify'd
   - Written to subprocess stdin with newline delimiter
   - Subprocess parses line-by-line as JSON

### Implications for PromptBuffer Design

1. **Must Use AsyncIterable Form**
   - To support control requests (interrupt, setModel, etc.)
   - String form lacks control capabilities

2. **Message Structure Requirements**
   - PromptBuffer yields complete SDKUserMessage structures via AsyncIterator
   - ClaudeSession passes AsyncIterator to SDK query() function
   - Separation of concerns: PromptBuffer handles buffering and yielding, ClaudeSession handles session lifecycle

3. **Implementation Pattern**
   ```javascript
   // PromptBuffer yields SDKUserMessage via AsyncIterator
   async *[Symbol.asyncIterator](signal) {
     while (!signal.aborted) {
       const content = await this.getNextContent();
       yield {
         type: "user",
         message: { role: "user", content }
       };
     }
   }
   ```

4. **Session Management**
   - session_id is injected by SDK, not by PromptBuffer or ClaudeSession
   - PromptBuffer doesn't need session awareness
   - Session resume handled at query() level via `options.resume` parameter

### Error Handling

- AsyncIterable errors bubble up through query generator
- AbortController.signal.aborted checks prevent unnecessary processing
- Transport errors trigger generator cleanup

### Best Practices (Updated from Spike Results)

1. **Omit session_id** - SDK generates its own, ignores user values
2. **Omit uuid** - Only useful in transcripts, not accessible in message stream
3. **Omit parent_tool_use_id** - SDK handles gracefully when missing
4. **Handle AbortController.signal** in generator for clean shutdown
5. **Keep generator alive** for control request support
6. **Use minimal message structure** - only `type` and `message` required

## Example Implementation

```javascript
class PromptBuffer {
  async *[Symbol.asyncIterator](signal) {
    while (!signal?.aborted) {
      // Wait for buffered content
      await this.onDataAvailable();

      if (signal?.aborted) break;

      // Get next content (batched or serial depending on implementation)
      const content = this.getNextContent();

      // Yield minimal SDKUserMessage structure
      yield {
        type: 'user',
        message: { role: 'user', content }
        // Omit session_id - SDK generates its own
        // Omit uuid - only useful in transcripts
        // Omit parent_tool_use_id - SDK handles gracefully
      };
    }
  }

  addPrompt(content, id) {
    this.buffer.push({ prompt: content, id });
    this.resolveDataAvailable(); // Signal data availability
  }
}

// Usage in ClaudeSession
const promptBuffer = new BatchedPromptBuffer(config);
const asyncIterator = promptBuffer[Symbol.asyncIterator](abortController.signal);
const query = queryFunction({ prompt: asyncIterator, options });
```