import type { ToolDefinition } from "./types.js";

export const META_TOOL_NAMES = ["search_tools", "get_tool_schema"] as const;

export const META_TOOLS: ToolDefinition[] = [
	{
		name: "search_tools",
		description:
			"Find tools with an RE2 regular expression, matched case-insensitively against each tool's full definition: name, description, tags, and input schema. Returns names, descriptions, risk level, and tags. RBAC filters results to tools you may use. Cover synonyms yourself with alternation, e.g. 'database|postgres|sql', and select on parameters by matching the schema, e.g. 'workspaceId'. Backreferences and lookaround are not supported. Use '.' to list the whole catalog.",
		inputSchema: {
			type: "object",
			properties: {
				pattern: {
					type: "string",
					minLength: 1,
					maxLength: 512,
					description:
						"RE2 regular expression, e.g. 'deploy|restart', '^render\\.(create|update)', or 'workspaceId'",
				},
				limit: {
					type: "integer",
					minimum: 1,
					maximum: 50,
					description: "Max results (default 50)",
				},
			},
			required: ["pattern"],
		},
		risk: "read",
		tags: ["meta"],
		providerId: "toolshed",
	},
	{
		name: "get_tool_schema",
		description:
			"Fetch the full input JSON Schema for a tool found via search_tools.",
		inputSchema: {
			type: "object",
			properties: {
				name: {
					type: "string",
					minLength: 1,
					description: "Fully qualified tool name, e.g. render.list_services",
				},
			},
			required: ["name"],
		},
		risk: "read",
		tags: ["meta"],
		providerId: "toolshed",
	},
];

export function isMetaTool(name: string): boolean {
	return (META_TOOL_NAMES as readonly string[]).includes(name);
}
