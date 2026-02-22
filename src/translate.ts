// Translation logic between OpenAI Chat Completions API and Chat Jimmy API

export interface OpenAIMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OpenAIRequest {
  model?: string;
  messages: OpenAIMessage[];
  stream?: boolean;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  [key: string]: unknown;
}

export interface JimmyRequest {
  messages: OpenAIMessage[];
  chatOptions: {
    selectedModel: string;
    systemPrompt: string;
    topK: number;
  };
  attachment: null;
}

export interface OpenAIStreamChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: [{
    index: 0;
    delta: { role?: "assistant"; content?: string };
    finish_reason: "stop" | null;
  }];
}

export interface OpenAICompletion {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: [{
    index: 0;
    message: { role: "assistant"; content: string };
    finish_reason: "stop";
  }];
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
}

export interface JimmyStats {
  prompt_tokens?: number;
  completion_tokens?: number;
  prefill_tokens?: number;
  decode_tokens?: number;
  total_tokens?: number;
  [key: string]: unknown;
}

const STATS_REGEX = /<\|stats\|>([\s\S]*?)<\|\/stats\|>/;

export function generateChatId(): string {
  return `chatcmpl-${crypto.randomUUID()}`;
}

export function translateRequest(openaiReq: OpenAIRequest, topK: number): JimmyRequest {
  const systemMessages: string[] = [];
  const chatMessages: OpenAIMessage[] = [];

  for (const msg of openaiReq.messages) {
    if (msg.role === "system") {
      systemMessages.push(msg.content);
    } else {
      chatMessages.push(msg);
    }
  }

  return {
    messages: chatMessages,
    chatOptions: {
      selectedModel: openaiReq.model || "llama3.1-8B",
      systemPrompt: systemMessages.join("\n"),
      topK,
    },
    attachment: null,
  };
}

export function stripStats(text: string): { content: string; stats: JimmyStats | null } {
  const match = text.match(STATS_REGEX);
  if (!match) {
    return { content: text, stats: null };
  }

  const content = text.replace(STATS_REGEX, "");
  let stats: JimmyStats | null = null;
  try {
    stats = JSON.parse(match[1]);
  } catch {
    // stats parse failed, ignore
  }

  return { content, stats };
}

export function buildStreamChunk(
  id: string,
  model: string,
  content: string,
  finishReason: "stop" | null = null,
  includeRole: boolean = false,
): string {
  const delta: { role?: "assistant"; content?: string } = {};
  if (includeRole) delta.role = "assistant";
  if (content) delta.content = content;

  const chunk: OpenAIStreamChunk = {
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      delta,
      finish_reason: finishReason,
    }],
  };

  return `data: ${JSON.stringify(chunk)}\n\n`;
}

export function buildCompletion(
  id: string,
  model: string,
  content: string,
  stats: JimmyStats | null,
): OpenAICompletion {
  return {
    id,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: "assistant", content },
      finish_reason: "stop",
    }],
    usage: {
      prompt_tokens: stats?.prefill_tokens ?? stats?.prompt_tokens ?? 0,
      completion_tokens: stats?.decode_tokens ?? stats?.completion_tokens ?? 0,
      total_tokens: stats?.total_tokens ?? 0,
    },
  };
}

export function buildModelsResponse() {
  return {
    object: "list",
    data: [
      {
        id: "llama3.1-8B",
        object: "model",
        created: 1700000000,
        owned_by: "chatjimmy",
      },
    ],
  };
}
