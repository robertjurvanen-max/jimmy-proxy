# jimmy-proxy

OpenAI-compatible proxy for [Chat Jimmy](https://chatjimmy.ai)'s ultra-fast Llama 3.1 8B inference (~15-24k tok/s). Use any OpenAI-compatible client — including OpenClaw — with Jimmy's free API.

## Architecture

```
Client (OpenAI format) → jimmy-proxy (localhost:3111) → chatjimmy.ai/api/chat (Jimmy format)
```

The proxy translates OpenAI Chat Completions API requests to Jimmy's format and streams responses back in OpenAI SSE format.

## Quick Start

```bash
bun install
bun run src/index.ts
```

The proxy starts on `http://localhost:3111`.

## API Examples

### Chat completion (non-streaming)

```bash
curl http://localhost:3111/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "llama3.1-8B",
    "messages": [{"role": "user", "content": "Hello!"}],
    "stream": false
  }'
```

### Chat completion (streaming)

```bash
curl http://localhost:3111/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "llama3.1-8B",
    "messages": [{"role": "user", "content": "Hello!"}],
    "stream": true
  }'
```

### List models

```bash
curl http://localhost:3111/v1/models
```

### Health check

```bash
curl http://localhost:3111/health
```

## OpenClaw Configuration

Add this to your OpenClaw provider config:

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

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3111` | Proxy listen port |
| `JIMMY_BASE_URL` | `https://chatjimmy.ai` | Jimmy API base URL |
| `JIMMY_TOP_K` | `8` | Default topK sampling parameter |

## Tests

```bash
bun test
```

Unit tests cover translation logic. Integration tests hit the real Jimmy API through the proxy.
