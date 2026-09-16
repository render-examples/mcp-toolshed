import { describe, expect, it } from "vitest";
import { redactArguments } from "../toolshed/redact.js";

describe("redactArguments", () => {
	it("redacts sensitive keys", () => {
		const out = redactArguments({
			id: "123",
			api_key: "secret",
			GITHUB_TOKEN: "tok",
		});
		expect(out.id).toBe("123");
		expect(out.api_key).toBe("[REDACTED]");
		expect(out.GITHUB_TOKEN).toBe("[REDACTED]");
	});

	it("redacts nested secrets and environment key/value records", () => {
		const out = redactArguments({
			deployment: {
				authorization: { token: "nested-token" },
				envVars: [
					{ key: "API_KEY", value: "nested-api-key" },
					{ key: "DATABASE_URL", value: "postgresql://secret" },
					{ name: "PRIVATE_KEY", val: "private-key-data" },
					{ key: "AWS_ACCESS_KEY_ID", value: "access-key" },
					{ key: "PUBLIC_URL", value: "https://example.com" },
				],
			},
		});
		expect(out).toEqual({
			deployment: {
				authorization: "[REDACTED]",
				envVars: [
					{ key: "API_KEY", value: "[REDACTED]" },
					{ key: "DATABASE_URL", value: "[REDACTED]" },
					{ name: "PRIVATE_KEY", val: "[REDACTED]" },
					{ key: "AWS_ACCESS_KEY_ID", value: "[REDACTED]" },
					{ key: "PUBLIC_URL", value: "https://example.com" },
				],
			},
		});
	});

	it("truncates oversized strings", () => {
		const out = redactArguments({ body: "abcdef" }, { maxStringLength: 3 });
		expect(out.body).toBe("abc…[TRUNCATED]");
	});

	it("redacts declared paths the key-name heuristic cannot catch", () => {
		const out = redactArguments(
			{
				workspaceId: "tea-123",
				envVars: [
					{ key: "STRIPE_KEY", value: "sk_live_secret" },
					{ key: "SENTRY_DSN", value: "https://abc@sentry.io/1" },
					{ key: "PUBLIC_URL", value: "https://example.com" },
				],
			},
			{ paths: ["envVars[].value"] },
		);
		expect(out).toEqual({
			workspaceId: "tea-123",
			envVars: [
				{ key: "STRIPE_KEY", value: "[REDACTED]" },
				{ key: "SENTRY_DSN", value: "[REDACTED]" },
				{ key: "PUBLIC_URL", value: "[REDACTED]" },
			],
		});
	});

	it("ignores declared paths that are absent or the wrong shape", () => {
		expect(
			redactArguments({ other: 1 }, { paths: ["envVars[].value"] }),
		).toEqual({ other: 1 });
		expect(
			redactArguments({ envVars: "not-an-array" }, { paths: ["envVars[].value"] }),
		).toEqual({ envVars: "not-an-array" });
	});

	it("redacts every element when the path ends at the array", () => {
		expect(
			redactArguments({ payloads: ["a", "b"] }, { paths: ["payloads[]"] }),
		).toEqual({ payloads: ["[REDACTED]", "[REDACTED]"] });
	});

	it("redacts a nested scalar path", () => {
		expect(
			redactArguments(
				{ config: { db: { dsn: "postgres://u:p@h/db" } } },
				{ paths: ["config.db.dsn"] },
			),
		).toEqual({ config: { db: { dsn: "[REDACTED]" } } });
	});
});
