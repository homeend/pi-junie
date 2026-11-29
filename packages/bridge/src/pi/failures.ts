// Turns Pi's error texts into neutral TurnFailures (category, safe title, details, recovery), like Junie's
// session failure presentation. No ACP here.

import type { TurnFailure } from "../core/types.ts";

const MAX_DETAILS = 2000;

/** Classifies a failed turn. `overflow` is Pi's own context-overflow verdict for the failed message. */
export function classifyFailure(message: string, options: { overflow?: boolean } = {}): TurnFailure {
	const details = cleanDetails(message);
	if (options.overflow) return { category: "limit", title: "The context window is full", details, actions: ["new_session"] };
	const status = httpStatus(message);
	if (status === 401 || status === 403) return { category: "access", title: `Access denied by the model provider (${status})`, details, actions: [] };
	if (status === 404) return { category: "request", title: "The model provider does not know this model or endpoint (404)", details, actions: [] };
	if (status === 408 || status === 504) return { category: "connection", title: "The model did not respond in time", details, actions: ["retry"] };
	// No retry: an immediate retry walks straight back into the same limit (Junie does the same).
	if (status === 429) return { category: "service", title: "The model provider is rate limiting requests", details, actions: [] };
	if (status !== undefined && status >= 500) return { category: "service", title: `The model provider is temporarily unavailable (${status})`, details, actions: ["retry"] };
	if (status !== undefined && status >= 400) return { category: "request", title: `The model provider rejected the request (${status})`, details, actions: [] };
	if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|socket hang up|network/i.test(message)) {
		return { category: "connection", title: "Could not reach the model provider", details, actions: ["retry"] };
	}
	if (/overloaded/i.test(message)) return { category: "service", title: "The model provider is overloaded", details, actions: ["retry"] };
	return { category: "unknown", title: "The run stopped", details, actions: ["retry"] };
}

/** Depleted provider allowance is a goal limit; a request/token-rate quota must not latch it. */
export function isProviderUsageLimit(message: string): boolean {
	// Pi exposes the provider status/type/body together as errorMessage, not a structured error.
	if (httpStatus(message) === 402 || /insufficient[_ -]quota|billing[_ -]error/i.test(message)) return true;
	if (/(?:credit|prepaid|account)[_ -]*balance.{0,80}(?:too[_ -]low|insufficient|exhaust|deplet)|(?:insufficient|exhausted|depleted|not enough)[_ -]*credits?|credits?[_ -]*(?:exhausted|depleted)/i.test(message)) return true;
	// RESOURCE_EXHAUSTED / "quota exceeded" alone can describe rate throttling. Explicit
	// temporary evidence wins over generic usage-limit wording; ambiguous quotas stay failures.
	if (/rate[_ -]*limit|too many requests|per[_ -]*(?:second|minute|hour)|retry[_ -]*(?:in|after)\s+\d+(?:\.\d+)?\s*(?:ms|milliseconds?|seconds?|minutes?|hours?)/i.test(message)) return false;
	return /(?:usage|spending|monthly|daily|credit|billing)[_ -]*(?:limit|quota|balance).{0,80}(?:reach|exceed|exhaust|insufficient)|(?:monthly|daily).{0,40}(?:usage|spending).{0,40}(?:reach|exceed|exhaust)/i.test(message);
}

/** A bounded, credential-redacted cause for persisted goal accounting failures, never the raw SDK body/headers. */
export function safeProviderDiagnostic(message: string): string {
	const status = httpStatus(message) ?? /API error \(([45]\d{2})\)/i.exec(message)?.[1];
	let text = message.trim();
	const json = text.indexOf("{");
	if (json >= 0) {
		try {
			// SDKs may prefix a JSON error body with the HTTP status/provider name. Keep only its message,
			// not arbitrary metadata (which may contain request headers or echoed credentials).
			const body = JSON.parse(text.slice(json));
			const detail = body?.error?.message ?? body?.message;
			text = typeof detail === "string" ? detail : text.slice(0, json);
		} catch {
			// A truncated/malformed body cannot be safely projected as plain text.
			text = text.slice(0, json);
		}
	}
	text = text.split(/[\r\n]/, 1)[0]!
		.replace(/\b(?:https?:\/\/|file:\/\/)\S+/gi, "<redacted URL>")
		.replace(/\b(?:bearer|basic)\s+\S+/gi, "<redacted credential>")
		.replace(/\bsk-[\w-]+/g, "<redacted credential>")
		.replace(/\b(?:headers?|[\w-]*(?:key|token|secret|authorization|password|cookie)[\w-]*)["']?\s*[:=].*$/gi, "<redacted credentials>")
		.replace(/[\x00-\x1f\x7f]/g, " ").trim();
	const detail = [status ? `HTTP ${status}` : "", text].filter(Boolean).join(": ") || "Provider request failed";
	return detail.length > 512 ? `${detail.slice(0, 511)}…` : detail;
}

/** HTTP status in Pi/SDK error texts: `404 Not Found`, `"code":404`, `status code 429`, ... */
function httpStatus(message: string): number | undefined {
	const match = /"code"\s*:\s*(\d{3})\b/.exec(message) ?? /\b(?:status(?: code)?|HTTP)\s*:?\s*(\d{3})\b/i.exec(message) ?? /^\s*(\d{3})\b/.exec(message);
	const code = match ? Number(match[1]) : undefined;
	return code !== undefined && code >= 400 && code < 600 ? code : undefined;
}

/** The provider's message for the details line: JSON error bodies reduced to their message, bounded. */
function cleanDetails(message: string): string | undefined {
	let text = message.trim();
	try {
		const parsed = JSON.parse(text) as { error?: { message?: unknown; status?: unknown } };
		const inner = parsed?.error;
		if (inner) text = [inner.message, inner.status].filter((v) => typeof v === "string" && v).join(" — ");
	} catch {
		// not JSON
	}
	if (!text) return undefined;
	return text.length > MAX_DETAILS ? `${text.slice(0, MAX_DETAILS - 1)}…` : text;
}
