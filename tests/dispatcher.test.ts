import { describe, expect, it } from "vitest";
import {
	AccessDeniedError,
	ToolshedDispatcher,
} from "../toolshed/dispatcher.js";
import { ToolRegistry } from "../toolshed/registry.js";
import type { ResolvedProvider, ToolDefinition } from "../toolshed/types.js";
import { InvalidToolArgumentsError } from "../toolshed/validate.js";

function mockRegistry(tools: ToolDefinition[]): ToolRegistry {
	const registry = Object.create(ToolRegistry.prototype) as ToolRegistry;
	const providers = new Map<string, ResolvedProvider>();

	for (const tool of tools) {
		if (!providers.has(tool.providerId)) {
			providers.set(tool.providerId, {
				config: {
					id: tool.providerId,
					type: "inline",
					toolPrefix: tool.providerId,
					tools: [],
				},
				tools: [],
				callTool: async () => ({
					content: [{ type: "text", text: "ok" }],
				}),
				status: () => ({
					id: tool.providerId,
					configured: true,
					healthy: true,
					toolCount: 1,
				}),
			});
		}
	}

	Object.assign(registry, {
		allTools: () => tools,
		getTool: (name: string) => tools.find((t) => t.name === name),
		getProvider: (id: string) => providers.get(id),
	});

	return registry;
}

const sampleTools: ToolDefinition[] = [
	{
		name: "render.list_services",
		description: "List services",
		inputSchema: { type: "object" },
		mutates: false,
		providerId: "render",
	},
	{
		name: "github.create_pull_request",
		description: "Open PR",
		inputSchema: {
			type: "object",
			properties: { title: { type: "string", minLength: 1 } },
			required: ["title"],
		},
		mutates: true,
		providerId: "github",
	},
];

const scopedTools: ToolDefinition[] = [
	{
		name: "render.get_service",
		description: "Get a service",
		inputSchema: { type: "object" },
		mutates: false,
		scopeArgument: "workspaceId",
		providerId: "render",
	},
	{
		name: "render.list_workspaces",
		description: "List workspaces",
		inputSchema: { type: "object" },
		mutates: false,
		providerId: "render",
	},
];

describe("dispatcher", () => {
	it("filters search results by RBAC", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(sampleTools));
		// "." matches every tool, so anything filtered out was filtered by RBAC:
		// the analyst may not discover the write-risk GitHub tool.
		const { results } = dispatcher.searchTools(".", { id: 1, role: "analyst" });
		expect(results.map((r) => r.name)).toEqual(["render.list_services"]);
	});

	it("denies schema access for out-of-scope tools", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(sampleTools));
		expect(() =>
			dispatcher.getToolSchema("github.create_pull_request", {
				id: 1,
				role: "analyst",
			}),
		).toThrow(AccessDeniedError);
	});

	it("allows a scoped key to act on a resource it was granted", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(scopedTools));
		expect(() =>
			dispatcher.authorize(
				"render.get_service",
				{ id: 1, role: "admin", scopes: { render: ["tea-allowed"] } },
				{ workspaceId: "tea-allowed" },
			),
		).not.toThrow();
	});

	it("denies a scoped key acting outside its resources", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(scopedTools));
		expect(() =>
			dispatcher.authorize(
				"render.get_service",
				{ id: 1, role: "admin", scopes: { render: ["tea-allowed"] } },
				{ workspaceId: "tea-other" },
			),
		).toThrow(AccessDeniedError);
	});

	it("treats a key with no scopes for the provider as unrestricted", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(scopedTools));
		expect(() =>
			dispatcher.authorize(
				"render.get_service",
				{ id: 1, role: "admin", scopes: { github: ["some-org"] } },
				{ workspaceId: "tea-anything" },
			),
		).not.toThrow();
	});

	it("denies a scoped key that omits the scope argument", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(scopedTools));
		expect(() =>
			dispatcher.authorize(
				"render.get_service",
				{ id: 1, role: "admin", scopes: { render: ["tea-allowed"] } },
				{},
			),
		).toThrow(AccessDeniedError);
	});

	it("skips the scope check for tools that name no scope argument", () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(scopedTools));
		expect(() =>
			dispatcher.authorize(
				"render.list_workspaces",
				{ id: 1, role: "admin", scopes: { render: ["tea-allowed"] } },
				{},
			),
		).not.toThrow();
	});

	it("validates arguments before invoking a provider", async () => {
		const dispatcher = new ToolshedDispatcher(mockRegistry(sampleTools));
		await expect(
			dispatcher.callTool(
				"github.create_pull_request",
				{},
				{ id: 1, role: "implementer" },
			),
		).rejects.toBeInstanceOf(InvalidToolArgumentsError);
	});
});
