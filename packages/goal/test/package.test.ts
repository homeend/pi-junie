import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const nodeVersion = Object.getOwnPropertyDescriptor(process.versions, "node")!;
const root = new URL("../", import.meta.url);
const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, root), "utf8"));
function useNode(version: string) {
  Object.defineProperty(process.versions, "node", { ...nodeVersion, value: version });
}
function bootstrapHost() {
  const handlers = new Map<string, (...args: any[]) => any>();
  const pi = {
    on: vi.fn((name: string, handler: (...args: any[]) => any) => { handlers.set(name, handler); }),
    registerTool: vi.fn(), registerCommand: vi.fn(),
  };
  return { pi, handlers };
}

afterEach(() => {
  Object.defineProperty(process.versions, "node", nodeVersion);
  vi.restoreAllMocks();
  vi.doUnmock("../src/goal-runtime-controller.ts");
  vi.resetModules();
});

describe("workspace package contract (all supported workspace Node versions)", () => {
  it("has separate entry/control exports and workspace check/test scripts", () => {
    const manifest = readJson("package.json");
    expect(manifest.name).toBe("pi-junie-goal");
    expect(manifest.private).toBe(true);
    expect(manifest.keywords).toContain("pi-package");
    expect(manifest.engines.node).toBe(">=24.0.0");
    expect(manifest.exports).toEqual({ ".": "./src/index.ts", "./control": "./src/control.ts" });
    expect(manifest.scripts).toEqual({ check: "tsc --noEmit -p .", test: "vitest run" });
    expect(readJson("tsconfig.json")).toMatchObject({ extends: "../../tsconfig.base.json" });
    const resolve = createRequire(import.meta.url).resolve;
    expect(resolve("pi-junie-goal")).toBe(fileURLToPath(new URL("src/index.ts", root)));
    expect(resolve("pi-junie-goal/control")).toBe(fileURLToPath(new URL("src/control.ts", root)));
  });

  it("retains exactly one extension discovery entry and the native create-goal prompt", () => {
    expect(readJson("package.json").pi).toEqual({ extensions: ["./extensions"], prompts: ["./prompts"] });
    expect(readdirSync(new URL("extensions/", root))).toEqual(["index.ts"]);
    expect(readFileSync(new URL("extensions/index.ts", root), "utf8").trim()).toBe('export { default } from "../src/index.ts";');
    const prompt = readFileSync(new URL("prompts/create-goal.md", root), "utf8");
    expect(prompt).toContain("replace_existing: true");
    expect(prompt).toContain("$@");
    expect(readFileSync(new URL("LICENSE", root), "utf8")).toContain("Mitch Fultz");
  });
});

describe("guarded entry and public factory", () => {
  it.each(["factory", "discovery"] as const)("%s refuses Node 22 before evaluating any runtime module, diagnosing once without stdout", async (entry) => {
    useNode("22.19.0");
    const evaluated = vi.fn(() => { throw new Error("unsupported runtime module evaluated"); });
    vi.doMock("../src/goal-runtime-controller.ts", evaluated);
    const onReady = vi.fn();
    const onDispose = vi.fn();
    const continuationAllowed = vi.fn();
    const factory = entry === "factory"
      ? (await import("../src/control.ts")).createGoalExtension({ onReady, onDispose, continuationAllowed })
      : (await import("../extensions/index.ts")).default;
    const { pi, handlers } = bootstrapHost();
    expect(evaluated).not.toHaveBeenCalled();
    await factory(pi as unknown as ExtensionAPI);
    expect(evaluated).not.toHaveBeenCalled();
    expect(pi.registerTool).not.toHaveBeenCalled();
    expect(pi.registerCommand).not.toHaveBeenCalled();
    expect([...handlers.keys()]).toEqual(["session_start"]);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const notify = vi.fn();
    const ctx = { hasUI: false, ui: { notify } } as unknown as ExtensionContext;
    await handlers.get("session_start")!({ type: "session_start" }, ctx);
    await handlers.get("session_start")!({ type: "session_start" }, ctx);
    expect(stderr).toHaveBeenCalledOnce();
    const text = String(stderr.mock.calls[0]![0]);
    expect(text).toMatch(/Node.*24/);
    expect(text).toContain("create_goal");
    expect(text).toMatch(/do not use.*\/create-goal/i);
    expect(stdout).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(onReady).not.toHaveBeenCalled();
    expect(onDispose).not.toHaveBeenCalled();
    expect(continuationAllowed).not.toHaveBeenCalled();
  });

  it("notifies the interactive UI once per instance instead of writing to stderr", async () => {
    useNode("23.11.0");
    vi.doMock("../src/goal-runtime-controller.ts", () => { throw new Error("runtime must stay unevaluated"); });
    const { createGoalExtension } = await import("../src/control.ts");
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const notify = vi.fn();
    const ctx = { hasUI: true, ui: { notify } } as unknown as ExtensionContext;
    for (let instance = 0; instance < 2; instance++) {
      const { pi, handlers } = bootstrapHost();
      await createGoalExtension()(pi as unknown as ExtensionAPI);
      await handlers.get("session_start")!({ type: "session_start" }, ctx);
      await handlers.get("session_start")!({ type: "session_start" }, ctx);
    }
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("/create-goal"), "warning");
    expect(stderr).not.toHaveBeenCalled();
  });

  it.each(["24.0.0", "26.13.0"])("lazily registers the runtime on supported Node %s with host options intact", async (version) => {
    useNode(version);
    const register = vi.fn();
    const evaluated = vi.fn(() => ({ registerGoalRuntimeController: register }));
    vi.doMock("../src/goal-runtime-controller.ts", evaluated);
    const { createGoalExtension, GOAL_CONTROL_API_VERSION } = await import("../src/control.ts");
    expect(GOAL_CONTROL_API_VERSION).toBe(1);
    const options = { onReady: vi.fn(), onDispose: vi.fn(), continuationAllowed: () => false };
    const factory = createGoalExtension(options);
    expect(evaluated).not.toHaveBeenCalled();
    const { pi } = bootstrapHost();
    await factory(pi as unknown as ExtensionAPI);
    expect(evaluated).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledExactlyOnceWith(pi, options);
    const nativeHost = bootstrapHost();
    await (await import("../extensions/index.ts")).default(nativeHost.pi as unknown as ExtensionAPI);
    expect(register).toHaveBeenLastCalledWith(nativeHost.pi, {});
    expect(nativeHost.pi.on).not.toHaveBeenCalled(); // no unsupported-runtime diagnostic
  });
});
