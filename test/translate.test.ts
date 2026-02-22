import { describe, expect, test } from "bun:test";
import {
  translateRequest,
  stripStats,
  buildStreamChunk,
  buildCompletion,
  buildModelsResponse,
  generateChatId,
  type OpenAIRequest,
} from "../src/translate";

describe("translateRequest", () => {
  test("extracts system messages into systemPrompt", () => {
    const req: OpenAIRequest = {
      model: "llama3.1-8B",
      messages: [
        { role: "system", content: "You are helpful." },
        { role: "user", content: "Hello" },
      ],
    };

    const result = translateRequest(req, 8);

    expect(result.chatOptions.systemPrompt).toBe("You are helpful.");
    expect(result.messages).toEqual([{ role: "user", content: "Hello" }]);
  });

  test("concatenates multiple system messages", () => {
    const req: OpenAIRequest = {
      model: "llama3.1-8B",
      messages: [
        { role: "system", content: "Be concise." },
        { role: "system", content: "Speak French." },
        { role: "user", content: "Hi" },
      ],
    };

    const result = translateRequest(req, 8);

    expect(result.chatOptions.systemPrompt).toBe("Be concise.\nSpeak French.");
    expect(result.messages).toHaveLength(1);
  });

  test("handles no system messages", () => {
    const req: OpenAIRequest = {
      model: "llama3.1-8B",
      messages: [{ role: "user", content: "Hello" }],
    };

    const result = translateRequest(req, 8);

    expect(result.chatOptions.systemPrompt).toBe("");
    expect(result.messages).toEqual([{ role: "user", content: "Hello" }]);
  });

  test("handles empty messages array", () => {
    const req: OpenAIRequest = {
      model: "llama3.1-8B",
      messages: [],
    };

    const result = translateRequest(req, 8);

    expect(result.chatOptions.systemPrompt).toBe("");
    expect(result.messages).toEqual([]);
  });

  test("maps model to selectedModel", () => {
    const req: OpenAIRequest = {
      model: "llama3.1-8B",
      messages: [{ role: "user", content: "Hi" }],
    };

    const result = translateRequest(req, 8);

    expect(result.chatOptions.selectedModel).toBe("llama3.1-8B");
  });

  test("defaults model when not provided", () => {
    const req: OpenAIRequest = {
      messages: [{ role: "user", content: "Hi" }],
    };

    const result = translateRequest(req, 8);

    expect(result.chatOptions.selectedModel).toBe("llama3.1-8B");
  });

  test("uses provided topK", () => {
    const req: OpenAIRequest = {
      messages: [{ role: "user", content: "Hi" }],
    };

    const result = translateRequest(req, 16);

    expect(result.chatOptions.topK).toBe(16);
  });

  test("sets attachment to null", () => {
    const req: OpenAIRequest = {
      messages: [{ role: "user", content: "Hi" }],
    };

    const result = translateRequest(req, 8);

    expect(result.attachment).toBeNull();
  });

  test("preserves user and assistant messages in order", () => {
    const req: OpenAIRequest = {
      messages: [
        { role: "system", content: "Be helpful" },
        { role: "user", content: "Hello" },
        { role: "assistant", content: "Hi there!" },
        { role: "user", content: "How are you?" },
      ],
    };

    const result = translateRequest(req, 8);

    expect(result.messages).toEqual([
      { role: "user", content: "Hello" },
      { role: "assistant", content: "Hi there!" },
      { role: "user", content: "How are you?" },
    ]);
  });

  test("ignores unsupported OpenAI params", () => {
    const req: OpenAIRequest = {
      model: "llama3.1-8B",
      messages: [{ role: "user", content: "Hi" }],
      temperature: 0.7,
      top_p: 0.9,
      max_tokens: 100,
    };

    const result = translateRequest(req, 8);

    expect(result).not.toHaveProperty("temperature");
    expect(result).not.toHaveProperty("top_p");
    expect(result).not.toHaveProperty("max_tokens");
  });
});

describe("stripStats", () => {
  test("strips stats block and parses JSON", () => {
    const text = 'Hello world<|stats|>{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}<|/stats|>';
    const result = stripStats(text);

    expect(result.content).toBe("Hello world");
    expect(result.stats).toEqual({
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
    });
  });

  test("returns original text when no stats block", () => {
    const text = "Hello world";
    const result = stripStats(text);

    expect(result.content).toBe("Hello world");
    expect(result.stats).toBeNull();
  });

  test("handles empty content before stats", () => {
    const text = '<|stats|>{"total_tokens":5}<|/stats|>';
    const result = stripStats(text);

    expect(result.content).toBe("");
    expect(result.stats).toEqual({ total_tokens: 5 });
  });

  test("handles malformed JSON in stats block", () => {
    const text = "Hello<|stats|>not-json<|/stats|>";
    const result = stripStats(text);

    expect(result.content).toBe("Hello");
    expect(result.stats).toBeNull();
  });

  test("handles empty string input", () => {
    const result = stripStats("");

    expect(result.content).toBe("");
    expect(result.stats).toBeNull();
  });
});

describe("buildStreamChunk", () => {
  test("builds a content chunk", () => {
    const chunk = buildStreamChunk("chatcmpl-123", "llama3.1-8B", "Hello");
    const parsed = JSON.parse(chunk.replace("data: ", "").trim());

    expect(parsed.id).toBe("chatcmpl-123");
    expect(parsed.object).toBe("chat.completion.chunk");
    expect(parsed.model).toBe("llama3.1-8B");
    expect(parsed.choices[0].delta.content).toBe("Hello");
    expect(parsed.choices[0].finish_reason).toBeNull();
  });

  test("builds a role chunk", () => {
    const chunk = buildStreamChunk("chatcmpl-123", "llama3.1-8B", "", null, true);
    const parsed = JSON.parse(chunk.replace("data: ", "").trim());

    expect(parsed.choices[0].delta.role).toBe("assistant");
  });

  test("builds a stop chunk", () => {
    const chunk = buildStreamChunk("chatcmpl-123", "llama3.1-8B", "", "stop");
    const parsed = JSON.parse(chunk.replace("data: ", "").trim());

    expect(parsed.choices[0].finish_reason).toBe("stop");
  });

  test("is formatted as SSE data line", () => {
    const chunk = buildStreamChunk("chatcmpl-123", "llama3.1-8B", "Hi");

    expect(chunk.startsWith("data: ")).toBe(true);
    expect(chunk.endsWith("\n\n")).toBe(true);
  });
});

describe("buildCompletion", () => {
  test("builds a complete response with stats", () => {
    const result = buildCompletion("chatcmpl-123", "llama3.1-8B", "Hello!", {
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
    });

    expect(result.id).toBe("chatcmpl-123");
    expect(result.object).toBe("chat.completion");
    expect(result.model).toBe("llama3.1-8B");
    expect(result.choices[0].message.role).toBe("assistant");
    expect(result.choices[0].message.content).toBe("Hello!");
    expect(result.choices[0].finish_reason).toBe("stop");
    expect(result.usage.prompt_tokens).toBe(10);
    expect(result.usage.completion_tokens).toBe(5);
    expect(result.usage.total_tokens).toBe(15);
  });

  test("defaults usage to zeros when no stats", () => {
    const result = buildCompletion("chatcmpl-123", "llama3.1-8B", "Hello!", null);

    expect(result.usage.prompt_tokens).toBe(0);
    expect(result.usage.completion_tokens).toBe(0);
    expect(result.usage.total_tokens).toBe(0);
  });
});

describe("buildModelsResponse", () => {
  test("returns llama3.1-8B model", () => {
    const result = buildModelsResponse();

    expect(result.object).toBe("list");
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe("llama3.1-8B");
    expect(result.data[0].owned_by).toBe("chatjimmy");
  });
});

describe("generateChatId", () => {
  test("generates unique IDs with chatcmpl- prefix", () => {
    const id1 = generateChatId();
    const id2 = generateChatId();

    expect(id1.startsWith("chatcmpl-")).toBe(true);
    expect(id2.startsWith("chatcmpl-")).toBe(true);
    expect(id1).not.toBe(id2);
  });
});
