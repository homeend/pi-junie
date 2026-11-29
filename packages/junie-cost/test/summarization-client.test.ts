// Offline provider-payload oracle: the real Responses adapter must not receive forced sampling from helpers.
import type { Model } from "@earendil-works/pi-ai";
import { stream } from "@earendil-works/pi-ai/api/openai-responses";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { createSummarizationClient } from "../src/summarization-client.ts";

function harness(id: string, reject = false) {
 const model: Model<"openai-responses"> = {
  id, name: id, api: "openai-responses", provider: "openai", baseUrl: "https://provider.invalid/v1",
  reasoning: true, input: ["text"], contextWindow: 100000, maxTokens: 4096,
  cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
 };
 const requests: Record<string, any>[] = [];
 const fetch: typeof globalThis.fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body)); requests.push(body);
  if (reject || "temperature" in body) return new Response(JSON.stringify({ error: {
   type: "invalid_request_error", message: "Unsupported parameter: 'temperature' is not supported with this model.",
  } }), { status: 400, headers: { "content-type": "application/json" } });
  const item = { type: "message", id: "msg_summary", role: "assistant", content: [{ type: "output_text", text: "Output summarized.", annotations: [] }] };
  const events = [
   { type: "response.output_item.done", output_index: 0, item },
   { type: "response.completed", response: { id: "resp_summary", status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 3, total_tokens: 13 } } },
  ];
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
 };
 const appendUsage = vi.fn();
 const complete = vi.fn((m, context, options) => stream(m, context, { ...options, apiKey: "test-key", fetch }).result());
 const ctx = { model, modelRegistry: { getAvailable: () => [model], complete }, sessionManager: { appendUsage } } as unknown as ExtensionContext;
 return { client: createSummarizationClient(ctx), requests, appendUsage, complete };
}
const context = { messages: [{ role: "user" as const, content: "Long output", timestamp: 0 }] };
const options = { timeoutMs: 1000, maxTokens: 256, usageKind: "tool_output_summary" };

describe("auxiliary sampling compatibility", () => {
 it.each(["gpt-6-luna", "future-reasoning-model"])("works with a provider that rejects temperature (%s), without a model whitelist", async id => {
  const { client, requests, appendUsage } = harness(id);
  const result = await client.complete(context, options);
  expect(result?.stopReason).toBe("stop");
  expect(result?.content).toContainEqual(expect.objectContaining({ type: "text", text: "Output summarized." }));
  expect(requests).toHaveLength(1);
  expect(requests[0]).not.toHaveProperty("temperature");
  expect(requests[0].reasoning.effort).toBe("low");
  expect(requests[0].max_output_tokens).toBe(256);
  expect(appendUsage).toHaveBeenCalledOnce();
 });
 it("still fails open on provider rejection in plain Pi, without inventing usage", async () => {
  const { client, requests, appendUsage } = harness("gpt-6-luna", true);
  await expect(client.complete(context, options)).resolves.toBeUndefined();
  expect(requests).toHaveLength(1);
  expect(appendUsage).not.toHaveBeenCalled();
 });
 it("still fails open on cancellation before dispatch", async () => {
  const { client, complete } = harness("gpt-6-luna");
  await expect(client.complete(context, { ...options, signal: AbortSignal.abort() })).resolves.toBeUndefined();
  expect(complete).not.toHaveBeenCalled();
 });
});
