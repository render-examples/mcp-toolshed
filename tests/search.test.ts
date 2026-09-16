import { describe, expect, it } from "vitest";
import { InvalidPatternError, searchCatalog } from "../toolshed/search.js";
import type { ToolDefinition } from "../toolshed/types.js";

const tools: ToolDefinition[] = [
	{
		name: "render.list_services",
		description: "List web services in a Render workspace",
		inputSchema: {
			type: "object",
			properties: { workspaceId: { type: "string" } },
			required: ["workspaceId"],
		},
		mutates: false,
		providerId: "render",
	},
	{
		name: "render.trigger_deploy",
		description: "Trigger a deploy for a service",
		inputSchema: {
			type: "object",
			properties: {
				workspaceId: { type: "string" },
				serviceId: { type: "string" },
			},
			required: ["workspaceId", "serviceId"],
		},
		mutates: true,
		providerId: "render",
	},
	{
		name: "render.create_postgres",
		description: "Create a new Postgres instance in a workspace",
		inputSchema: {
			type: "object",
			properties: {
				workspaceId: { type: "string" },
				plan: { type: "string", enum: ["free", "starter"] },
			},
			required: ["workspaceId"],
		},
		mutates: true,
		providerId: "render",
	},
	{
		name: "github.create_pull_request",
		description: "Create a pull request on GitHub",
		inputSchema: {
			type: "object",
			properties: {
				owner: { type: "string" },
				repo: { type: "string" },
				head: { type: "string" },
				base: { type: "string" },
			},
			required: ["owner", "repo", "head", "base"],
		},
		mutates: true,
		providerId: "github",
	},
	{
		name: "slack.post_message",
		description: "Post a new message to a Slack channel",
		inputSchema: {
			type: "object",
			properties: {
				channel_id: { type: "string" },
				text: { type: "string" },
			},
			required: ["channel_id", "text"],
		},
		mutates: true,
		providerId: "slack",
	},
];

function names(pattern: string, limit?: number): string[] {
	return searchCatalog(tools, pattern, limit).results.map((r) => r.name);
}

describe("searchCatalog", () => {
	it("matches against tool names", () => {
		expect(names("^render\\.")).toEqual([
			"render.create_postgres",
			"render.list_services",
			"render.trigger_deploy",
		]);
	});

	it("matches against descriptions", () => {
		expect(names("pull request")).toEqual(["github.create_pull_request"]);
	});

	it("reports whether each match mutates state", () => {
		const { results } = searchCatalog(tools, "list_services");
		expect(results).toEqual([
			{
				name: "render.list_services",
				description: "List web services in a Render workspace",
				mutates: false,
			},
		]);
	});

	it("matches against input schema parameters", () => {
		expect(names("workspaceId")).toEqual([
			"render.create_postgres",
			"render.list_services",
			"render.trigger_deploy",
		]);
		expect(names("channel_id")).toEqual(["slack.post_message"]);
		expect(names("serviceId")).toEqual(["render.trigger_deploy"]);
	});

	it("matches schema values, not just parameter names", () => {
		expect(names("starter")).toEqual(["render.create_postgres"]);
	});

	it("lets the caller express synonyms with alternation", () => {
		expect(names("postgres|database|datastore")).toEqual([
			"render.create_postgres",
		]);
	});

	it("is case-insensitive", () => {
		expect(names("POSTGRES")).toEqual(["render.create_postgres"]);
	});

	it("supports anchored and grouped patterns", () => {
		expect(names("^(render|github)\\.create_")).toEqual([
			"github.create_pull_request",
			"render.create_postgres",
		]);
	});

	it("lists the whole catalog for '.'", () => {
		expect(names(".")).toHaveLength(tools.length);
	});

	it("returns an empty set when nothing matches, without falling back", () => {
		const outcome = searchCatalog(tools, "zzzz");
		expect(outcome.results).toEqual([]);
		expect(outcome.truncated).toBe(0);
	});

	it("does not let '.' match across field boundaries", () => {
		// "services" ends the name; "List" starts the description.
		expect(names("list_services.List")).toEqual([]);
	});

	it("reports how many matches the limit cut off", () => {
		const outcome = searchCatalog(tools, "^render\\.", 2);
		expect(outcome.results).toHaveLength(2);
		expect(outcome.truncated).toBe(1);
	});

	it("rejects an empty pattern", () => {
		expect(() => searchCatalog(tools, "   ")).toThrow(InvalidPatternError);
	});

	it("rejects an over-long pattern", () => {
		expect(() => searchCatalog(tools, "a".repeat(513))).toThrow(
			/exceeds 512 characters/,
		);
	});

	it("rejects unsupported Perl syntax with a legible message", () => {
		expect(() => searchCatalog(tools, "(?=deploy)")).toThrow(
			InvalidPatternError,
		);
		expect(() => searchCatalog(tools, "(a)\\1")).toThrow(InvalidPatternError);
	});

	it("resolves catastrophic-backtracking patterns in linear time", () => {
		const started = Date.now();
		expect(names("(a+)+$")).toEqual([]);
		expect(Date.now() - started).toBeLessThan(1_000);
	});
});
