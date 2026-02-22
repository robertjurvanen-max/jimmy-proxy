import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import type { Server } from "bun";

// Use port 0 to get a random available port
process.env.PORT = "0";

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const mod = await import("../src/index.ts");
  server = mod.default;
  baseUrl = `http://localhost:${server.port}`;
});

afterAll(() => {
  server?.stop();
});

describe("integration: /health", () => {
  test("returns ok status", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.status).toBe("ok");
  });
});

describe("integration: /v1/models", () => {
  test("returns models list", async () => {
    const res = await fetch(`${baseUrl}/v1/models`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.object).toBe("list");
    expect(body.data[0].id).toBe("llama3.1-8B");
  });
});

describe("integration: /v1/chat/completions", () => {
  test("returns 400 for invalid JSON", async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not-json",
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toBeDefined();
  });

  test("returns 400 for missing messages", async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "llama3.1-8B" }),
    });
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error).toContain("messages");
  });

  test("returns 404 for unknown endpoint", async () => {
    const res = await fetch(`${baseUrl}/v1/unknown`);

    expect(res.status).toBe(404);
  });

  test("non-streaming request to Jimmy API", async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama3.1-8B",
        messages: [
          { role: "system", content: "Reply with exactly one word." },
          { role: "user", content: "Say hello." },
        ],
        stream: false,
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.object).toBe("chat.completion");
    expect(body.id).toMatch(/^chatcmpl-/);
    expect(body.choices[0].message.role).toBe("assistant");
    expect(body.choices[0].message.content).toBeTruthy();
    expect(body.choices[0].finish_reason).toBe("stop");
    expect(body.choices[0].message.content).not.toContain("<|stats|>");
  });

  test("streaming request to Jimmy API", async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama3.1-8B",
        messages: [
          { role: "system", content: "Reply with exactly one word." },
          { role: "user", content: "Say hello." },
        ],
        stream: true,
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");

    const text = await res.text();
    const lines = text.split("\n").filter((l) => l.startsWith("data: "));

    expect(lines.length).toBeGreaterThan(1);

    for (const line of lines) {
      const data = line.replace("data: ", "");
      if (data === "[DONE]") continue;
      const chunk = JSON.parse(data);
      expect(chunk.object).toBe("chat.completion.chunk");
      expect(chunk.id).toMatch(/^chatcmpl-/);
      if (chunk.choices[0].delta.content) {
        expect(chunk.choices[0].delta.content).not.toContain("<|stats|>");
      }
    }

    expect(lines[lines.length - 1]).toBe("data: [DONE]");

    const secondToLast = JSON.parse(lines[lines.length - 2].replace("data: ", ""));
    expect(secondToLast.choices[0].finish_reason).toBe("stop");
  });
});
