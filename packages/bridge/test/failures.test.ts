// Pi error texts -> neutral failures (src/pi/failures.ts).
import { describe, expect, it } from "vitest";
import { classifyFailure, isProviderUsageLimit, safeProviderDiagnostic } from "../src/pi/failures.ts";

describe("classifyFailure", () => {
	it("maps provider statuses to Junie's categories and recovery actions", () => {
		const of = (m: string) => {
			const f = classifyFailure(m);
			return [f.category, f.actions.join(",")];
		};
		expect(of('{"error":{"message":"","code":404,"status":"Not Found"}}')).toEqual(["request", ""]);
		expect(of("401 Unauthorized: invalid x-api-key")).toEqual(["access", ""]);
		expect(of("429 Too Many Requests")).toEqual(["service", ""]);
		expect(of('{"error":{"message":"Overloaded","code":529}}')).toEqual(["service", "retry"]);
		expect(of("TypeError: fetch failed")).toEqual(["connection", "retry"]);
		expect(of("something odd")).toEqual(["unknown", "retry"]);
		expect(classifyFailure("prompt is too long", { overflow: true })).toMatchObject({ category: "limit", actions: ["new_session"] });
	});

	it("distinguishes provider usage/billing exhaustion from transient rate limits and failures", () => {
		for (const message of [
			"402 Payment Required", '{"error":{"type":"billing_error","message":"Monthly usage limit reached"}}', "429 insufficient_quota", "Credit balance exhausted",
			'400 {"error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}',
			"Insufficient credits", "Monthly usage quota exceeded", "Daily spending limit reached",
		]) expect(isProviderUsageLimit(message), message).toBe(true);
		for (const message of [
			"429 Too Many Requests", "Rate limit reached", "529 Overloaded", "400 Invalid parameter", "fetch failed", "The context window is full", "Quota exceeded",
			'429 {"error":{"type":"rate_limit_error","message":"Quota exceeded for metric \'Generate Content requests per minute\' and limit \'GenerateRequestsPerMinutePerProjectPerModel\'. Please retry in 20 seconds."}}',
			"RESOURCE_EXHAUSTED: quota exceeded for tokens per minute", "Usage quota exceeded; retry after 10 seconds", "Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel",
		]) expect(isProviderUsageLimit(message), message).toBe(false);
	});

	it("bounds and redacts provider diagnostics before they enter saved goal policy or visible stop reasons", () => {
		const reason = "Unsupported parameter: 'temperature' is not supported with this model.";
		for (const message of [
			`400 ${JSON.stringify({ error: { message: reason }, headers: { authorization: "Bearer fake-secret" } })}`,
			`air-openai API error (400): ${JSON.stringify({ message: reason, headers: { "x-api-key": "fake-secret" } })}`,
			`400 ${reason}\nAuthorization: Bearer fake-secret`,
			`400 ${reason} authorization=Bearer fake-secret`,
		]) {
			const safe = safeProviderDiagnostic(message);
			expect(safe).toContain(reason);
			expect(safe).toContain("400");
			expect(safe).not.toMatch(/fake-secret|authorization|x-api-key/i);
		}
		expect(safeProviderDiagnostic('400 {"headers":{"x-secret":"fake-secret"}')).not.toContain("fake-secret");
		expect(safeProviderDiagnostic("Bad request: Bearer fake-secret at https://example.invalid/?key=fake-secret")).not.toContain("fake-secret");
		expect(safeProviderDiagnostic("400 " + "x".repeat(5000)).length).toBeLessThanOrEqual(512);
	});

	it("keeps the provider's own words as details, not raw JSON", () => {
		expect(classifyFailure('{"error":{"message":"","code":404,"status":"Not Found"}}').details).toBe("Not Found");
		expect(classifyFailure('{"error":{"message":"model gemini-x is not available","code":400}}')).toMatchObject({
			title: "The model provider rejected the request (400)",
			details: "model gemini-x is not available",
		});
		expect(classifyFailure("x".repeat(5000)).details?.length).toBe(2000);
	});
});
