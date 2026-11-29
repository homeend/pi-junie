// Owner AIR hand-test regression: ACP -> actual copied goal + Junie Cost -> fake OpenAI Responses proxy.
// Setup envelope follows the recorded Junie contract; helper rejection/clear errors are contract-derived.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AcpAgent } from "../src/acp/agent.ts";
import { PiBackend } from "../src/pi/backend.ts";
import { startFakeProxy, type FakeRequest } from "./fake-proxy.ts";
import { MemoryWire } from "./harness.ts";

const supported = Number(process.versions.node.split(".")[0]) >= 24;
const cleanup: (() => unknown | Promise<unknown>)[] = [];
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action(); });
function temp() {
 const path = mkdtempSync(join(tmpdir(), "pi-goal-helper-"));
 cleanup.push(() => rmSync(path, { recursive: true, force: true }));
 return path;
}
const summary = (req: FakeRequest) => req.body.model === "gpt-6-luna";
const rejection = { status: 400, error: {
 type: "invalid_request_error", message: "Unsupported parameter: 'temperature' is not supported with this model.",
 // Deliberately hostile provider metadata must never be copied into the visible/persisted stop reason.
 headers: { authorization: "Bearer fake-helper-secret" }, token: "fake-body-secret",
} };

describe.skipIf(!supported)(`goal large-output helper${supported ? "" : " (SKIPPED: requires Node >=24)"}`, () => {
 it.each([false, true])("omits unsupported sampling and keeps rejected helper accounting fail-closed (reject=%s)", async reject => {
  let main = 0;
  const proxy = await startFakeProxy({
   listing: path => path.endsWith("/models/user") ? [200, { data: [{ id: "gpt-6.1-sol" }, { id: "gpt-6-luna" }] }] : undefined,
   failure: req => summary(req) && (reject || "temperature" in req.body) ? rejection : undefined,
   reply: req => {
    if (summary(req)) return "Large output summarized without sampling overrides.";
    main++;
    if (main === 1) return { tool: "bash", input: { command: "printf '%012000d' 0" } };
    if (main === 2) return { tool: "update_goal", input: { status: "complete" } };
    return "Done.";
   },
  }); cleanup.push(() => proxy.close());
  const backend = await PiBackend.create({
   stateDir: temp(), goalPackageDirectory: fileURLToPath(new URL("../../goal", import.meta.url)),
   bundledPlugins: [fileURLToPath(new URL("../../junie-cost", import.meta.url))],
  });
  backend.bindProvider({ slotId: "openai", apiType: "openai", baseUrl: `${proxy.url}/v1`, headers: {} });
  await backend.modelsSettled(5000);
  const wire = new MemoryWire();
  wire.clientHandler = () => ({ action: "accept", content: { braveMode: "on", maxSessionCostUsd: 5 } });
  new AcpAgent(wire.agentTransport, backend);
  let id = 0;
  const call = (method: string, params: Record<string, unknown> = {}) => wire.send({ jsonrpc: "2.0", id: ++id, method, params }, 30000) as Promise<Record<string, any>>;
  await call("initialize", { protocolVersion: 1, clientCapabilities: { elicitation: { form: {} } } });
  const cwd = temp();
  const sessionId = (await call("session/new", { cwd })).result.sessionId;
  cleanup.push(() => call("session/close", { sessionId }));
  const result = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: "/goal Output helper" }] });
  expect(result.result.stopReason).toBe("end_turn");
  const posts = proxy.requests.filter(r => r.method === "POST");
  expect(posts.filter(summary)).toHaveLength(reject ? 1 : 2); // bash display + successful update_goal background summary.
  for (const helper of posts.filter(summary)) expect(helper.body).not.toHaveProperty("temperature");
  const updates = JSON.stringify(wire.updates("agent_message_chunk"));
  const transcript = readFileSync(backend.store.transcriptPath(sessionId, cwd)!, "utf8");
  if (reject) {
   expect(posts).toHaveLength(2); // Initial model + rejected helper. No paid continuation or retry.
   expect(updates).toContain("Unsupported parameter: 'temperature'");
   expect(updates).not.toContain("retry with a priced model");
   expect(updates).not.toMatch(/fake-(?:helper|body)-secret|authorization/i);
   expect(transcript).not.toMatch(/fake-(?:helper|body)-secret|authorization/i);
   expect(transcript).not.toContain('"kind":"tool_output_summary"');
  } else {
   expect(posts).toHaveLength(5); // Three parent requests + two summaries (bash display and update_goal background).
   expect(posts.filter(r => !summary(r))[1].body.input.some((item: any) => item.type === "function_call_output" && item.output.includes("Large output summarized without sampling overrides."))).toBe(true);
   expect(transcript).toContain('"kind":"tool_output_summary"');
   expect(updates).not.toContain("Goal accounting is unknown");
  }
  await call("session/close", { sessionId });
  const loaded = (await backend.resumeSession({ sessionId, cwd, questionForms: true }))!.session;
  cleanup.push(() => loaded.close());
  expect(loaded.goal!.snapshot()).toMatchObject({ policyState: reject ? "disabled" : "complete", costLimitUsd: 5 });
  if (reject) {
   expect(loaded.goal!.snapshot()!.reason).toContain("Unsupported parameter: 'temperature'");
   expect(loaded.goal!.snapshot()!.goalCostUsd).toBeGreaterThan(0); // Known parent spend retained, helper not assumed free.
  }
  expect(proxy.requests.filter(r => r.method === "POST")).toHaveLength(posts.length);
 });
});
