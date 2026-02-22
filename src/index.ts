import {
  translateRequest,
  generateChatId,
  stripStats,
  buildStreamChunk,
  buildCompletion,
  buildModelsResponse,
  type OpenAIRequest,
} from "./translate";

const PORT = parseInt(process.env.PORT || "3111", 10);
const JIMMY_BASE_URL = process.env.JIMMY_BASE_URL || "https://chatjimmy.ai";
const JIMMY_TOP_K = parseInt(process.env.JIMMY_TOP_K || "8", 10);

async function handleChatCompletions(req: Request): Promise<Response> {
  let body: OpenAIRequest;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.messages || !Array.isArray(body.messages)) {
    return Response.json({ error: "messages array is required" }, { status: 400 });
  }

  const jimmyReq = translateRequest(body, JIMMY_TOP_K);
  const model = jimmyReq.chatOptions.selectedModel;
  const chatId = generateChatId();

  let jimmyRes: Response;
  try {
    jimmyRes = await fetch(`${JIMMY_BASE_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(jimmyReq),
    });
  } catch (err) {
    return Response.json(
      { error: `Jimmy API unreachable: ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 502 },
    );
  }

  if (!jimmyRes.ok) {
    return Response.json(
      { error: `Jimmy API error: ${jimmyRes.status} ${jimmyRes.statusText}` },
      { status: 502 },
    );
  }

  if (body.stream) {
    return handleStreaming(jimmyRes, chatId, model);
  } else {
    return handleNonStreaming(jimmyRes, chatId, model);
  }
}

function handleStreaming(jimmyRes: Response, chatId: string, model: string): Response {
  const reader = jimmyRes.body!.getReader();
  const decoder = new TextDecoder();
  let sentRole = false;
  let statsBuffer = "";
  let inStats = false;

  const stream = new ReadableStream({
    async pull(controller) {
      const encoder = new TextEncoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          // Send final stop chunk
          const stopChunk = buildStreamChunk(chatId, model, "", "stop");
          controller.enqueue(encoder.encode(stopChunk));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();

          // Log stats if we captured any
          if (statsBuffer) {
            try {
              const stats = JSON.parse(statsBuffer);
              console.log(`[jimmy-stats] ${JSON.stringify(stats)}`);
            } catch { /* ignore */ }
          }
          return;
        }

        let text = decoder.decode(value, { stream: true });

        // Handle stats block detection
        const statsStartIdx = text.indexOf("<|stats|>");
        if (statsStartIdx !== -1) {
          // Send content before the stats block
          const beforeStats = text.substring(0, statsStartIdx);
          if (beforeStats) {
            if (!sentRole) {
              controller.enqueue(encoder.encode(buildStreamChunk(chatId, model, "", null, true)));
              sentRole = true;
            }
            controller.enqueue(encoder.encode(buildStreamChunk(chatId, model, beforeStats)));
          }

          // Check if stats block is complete in this chunk
          const statsEndIdx = text.indexOf("<|/stats|>");
          if (statsEndIdx !== -1) {
            statsBuffer = text.substring(statsStartIdx + 9, statsEndIdx);
            // Any content after the stats block (unlikely but handle it)
            const afterStats = text.substring(statsEndIdx + 10);
            if (afterStats) {
              controller.enqueue(encoder.encode(buildStreamChunk(chatId, model, afterStats)));
            }
          } else {
            // Stats block spans multiple chunks
            statsBuffer = text.substring(statsStartIdx + 9);
            inStats = true;
          }
          continue;
        }

        if (inStats) {
          const statsEndIdx = text.indexOf("<|/stats|>");
          if (statsEndIdx !== -1) {
            statsBuffer += text.substring(0, statsEndIdx);
            inStats = false;
            const afterStats = text.substring(statsEndIdx + 10);
            if (afterStats) {
              controller.enqueue(encoder.encode(buildStreamChunk(chatId, model, afterStats)));
            }
          } else {
            statsBuffer += text;
          }
          continue;
        }

        // Normal content
        if (!sentRole) {
          controller.enqueue(encoder.encode(buildStreamChunk(chatId, model, "", null, true)));
          sentRole = true;
        }
        controller.enqueue(encoder.encode(buildStreamChunk(chatId, model, text)));
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "Connection": "keep-alive",
    },
  });
}

async function handleNonStreaming(jimmyRes: Response, chatId: string, model: string): Promise<Response> {
  const rawText = await jimmyRes.text();
  const { content, stats } = stripStats(rawText);

  if (stats) {
    console.log(`[jimmy-stats] ${JSON.stringify(stats)}`);
  }

  const completion = buildCompletion(chatId, model, content, stats);
  return Response.json(completion);
}

function handleRequest(req: Request): Response | Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;

  if (path === "/health" && req.method === "GET") {
    return Response.json({ status: "ok" });
  }

  if (path === "/v1/models" && req.method === "GET") {
    return Response.json(buildModelsResponse());
  }

  if (path === "/v1/chat/completions" && req.method === "POST") {
    return handleChatCompletions(req);
  }

  return Response.json({ error: "Not found" }, { status: 404 });
}

const server = Bun.serve({
  port: PORT,
  fetch: handleRequest,
});

console.log(`jimmy-proxy listening on http://localhost:${server.port}`);

export default server;
