# Jimmy Proxy — OpenAI-Compatible Wrapper for Chat Jimmy

## Overview

A lightweight Bun HTTP proxy that translates OpenAI Chat Completions API format to/from Chat Jimmy's API (`https://chatjimmy.ai/api/chat`). This allows any OpenAI-compatible client (including OpenClaw) to use Jimmy's ultra-fast Llama 3.1 8B inference (~15-24k tok/s).

## Architecture

```
Client (OpenAI format) → Proxy (localhost:3111) → chatjimmy.ai/api/chat (Jimmy format)
```

## API Translation

### Inbound (OpenAI format → Jimmy format)

**Client sends:**
```
POST /v1/chat/completions
Content-Type: application/json

{
  "model": "llama3.1-8B",
  "messages": [
    {"role": "system", "content": "You are helpful."},
    {"role": "user", "content": "Hello"}
  ],
  "stream": true,
  "temperature": 0.7
}
```

**Proxy translates to:**
```
POST https://chatjimmy.ai/api/chat
Content-Type: application/json

{
  "messages": [
    {"role": "user", "content": "Hello"}
  ],
  "chatOptions": {
    "selectedModel": "llama3.1-8B",
    "systemPrompt": "You are helpful.",
    "topK": 8
  },
  "attachment": null
}
```

**Translation rules:**
- Extract `system` role messages → concatenate into `chatOptions.systemPrompt`
- Pass remaining messages (user/assistant) in `messages` array
- `topK` defaults to 8 (Jimmy's default)
- `model` field maps to `chatOptions.selectedModel`
- Ignore unsupported OpenAI params (temperature, top_p, max_tokens, etc.) — Jimmy doesn't support them

### Outbound (Jimmy format → OpenAI format)

**Jimmy responds with:**
- `Content-Type: text/event-stream`
- Plain text streamed character by character
- Ends with `<|stats|>{...json...}<|/stats|>`

**Proxy must:**

**Streaming mode (`stream: true`):**
- Stream each text chunk as OpenAI SSE format:
  ```
  data: {"id":"chatcmpl-xxx","object":"chat.completion.chunk","created":1234,"model":"llama3.1-8B","choices":[{"index":0,"delta":{"role":"assistant","content":"Hello"},"finish_reason":null}]}
  
  ```
- Strip the `<|stats|>...<|/stats|>` block — do NOT send to client
- Parse stats JSON and log to stdout (for debugging)
- Send final chunk with `finish_reason: "stop"` then `data: [DONE]`

**Non-streaming mode (`stream: false` or omitted):**
- Buffer the entire response
- Strip `<|stats|>` block
- Return standard OpenAI completion response:
  ```json
  {
    "id": "chatcmpl-xxx",
    "object": "chat.completion",
    "created": 1234,
    "model": "llama3.1-8B",
    "choices": [{
      "index": 0,
      "message": {"role": "assistant", "content": "Hello"},
      "finish_reason": "stop"
    }],
    "usage": {
      "prompt_tokens": 13,
      "completion_tokens": 10,
      "total_tokens": 23
    }
  }
  ```
- Populate `usage` from the stats block if available

## Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/v1/chat/completions` | POST | Main chat completions endpoint |
| `/v1/models` | GET | List available models (returns `llama3.1-8B`) |
| `/health` | GET | Health check (returns `{"status": "ok"}`) |

## Configuration

Via environment variables:
- `PORT` — proxy port (default: `3111`)
- `JIMMY_BASE_URL` — upstream URL (default: `https://chatjimmy.ai`)
- `JIMMY_TOP_K` — default topK value (default: `8`)

## Technical Requirements

- **Runtime:** Bun
- **Dependencies:** Zero external dependencies (Bun's built-in HTTP server + fetch)
- **Single file:** `src/index.ts` for the proxy server
- **Separate modules:** Keep translation logic in `src/translate.ts` for testability

## Files to Create

```
jimmy-proxy/
├── src/
│   ├── index.ts          # HTTP server, routing, request handling
│   └── translate.ts      # Request/response translation functions
├── test/
│   ├── translate.test.ts # Unit tests for translation logic
│   └── integration.test.ts # Integration test hitting real Jimmy API
├── package.json
├── tsconfig.json
├── .gitignore
└── README.md
```

## Tests

### Unit tests (`translate.test.ts`)
- OpenAI request → Jimmy request translation
- System prompt extraction from messages
- Jimmy plain text → OpenAI streaming chunks
- Jimmy plain text → OpenAI non-streaming response
- Stats block parsing and stripping
- Edge cases: empty messages, no system prompt, multiple system messages

### Integration tests (`integration.test.ts`)
- Real request to Jimmy API via the proxy (streaming)
- Real request to Jimmy API via the proxy (non-streaming)
- `/v1/models` endpoint
- `/health` endpoint
- Error handling (malformed request)

## README.md

Include:
- What this is and why (15-24k tok/s inference)
- Quick start (`bun install && bun run src/index.ts`)
- API examples with curl
- OpenClaw provider configuration snippet:
  ```json
  "models": {
    "providers": {
      "jimmy": {
        "baseUrl": "http://localhost:3111/v1",
        "auth": "api-key",
        "models": [{
          "id": "llama3.1-8B",
          "name": "Jimmy Llama 3.1 8B",
          "api": "openai-chat",
          "contextWindow": 6144,
          "maxTokens": 6144,
          "cost": { "input": 0, "output": 0 }
        }]
      }
    }
  }
  ```
- Environment variables
- How it works (architecture diagram)

## Important Notes

- Jimmy API requires NO authentication — the proxy should accept any API key (or none) and not forward it
- The `<|stats|>` block MUST be completely stripped from the response — it's not valid content
- Stats should be logged to stdout with a `[jimmy-stats]` prefix for debugging
- Generate unique `chatcmpl-` IDs for each request using crypto.randomUUID()
- The proxy should handle Jimmy being down gracefully (502 with clear error message)
