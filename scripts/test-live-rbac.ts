import { McpRemoteClient } from "../toolshed/mcp-client.js";
import type { ToolCallResult } from "../toolshed/types.js";

const URL =
	process.env.TOOLSHED_URL?.trim() ?? "http://localhost:3000/mcp";

interface SearchHit {
	name: string;
	description?: string;
	mutates?: boolean;
}

interface Expectation {
	label: string;
	key: string | undefined;
	run: (client: McpRemoteClient) => Promise<void>;
}

function clientFor(key: string): McpRemoteClient {
	return new McpRemoteClient(URL, { Authorization: `Bearer ${key}` });
}

async function search(
	client: McpRemoteClient,
	pattern: string,
): Promise<SearchHit[]> {
	const result = await client.callTool("search_tools", { pattern, limit: 50 });
	const payload = JSON.parse(firstText(result) ?? "{}") as {
		results?: SearchHit[];
	};
	return payload.results ?? [];
}

async function schemaAllowed(
	client: McpRemoteClient,
	name: string,
): Promise<boolean> {
	const result = await client.callTool("get_tool_schema", { name });
	return !result.isError;
}

async function callAllowed(
	client: McpRemoteClient,
	name: string,
): Promise<boolean> {
	const result = await client.callTool(name, {});
	if (result.isError && firstText(result)?.includes("Access denied")) {
		return false;
	}
	// Upstream validation errors still mean RBAC allowed the call.
	return true;
}

function firstText(result: ToolCallResult): string | undefined {
	const content = result.content.find((part) => part.type === "text");
	return content?.type === "text" ? content.text : undefined;
}

function pick(
	hits: SearchHit[],
	predicate: (hit: SearchHit) => boolean,
): SearchHit | undefined {
	return hits.find(predicate);
}

async function main(): Promise<void> {
	const adminKey = process.env.TOOLSHED_API_KEY?.trim();
	const analystKey = process.env.TOOLSHED_KEY_ANALYST?.trim();
	const implementerKey = process.env.TOOLSHED_KEY_IMPLEMENTER?.trim();

	if (!adminKey) {
		console.error("Set TOOLSHED_API_KEY (admin) to run live RBAC tests.");
		process.exit(1);
	}

	const expectations: Expectation[] = [
		{
			label: "admin connects and lists meta-tools",
			key: adminKey,
			run: async (client) => {
				const tools = await client.listTools();
				const names = tools.map((t) => t.name).sort();
				if (!names.includes("search_tools") || !names.includes("get_tool_schema")) {
					throw new Error(`expected meta-tools, got ${names.join(", ")}`);
				}
			},
		},
		{
			label: "admin search spans render + github",
			key: adminKey,
			run: async (client) => {
				const hits = await search(client, "^(render|github)\\.");
				const prefixes = new Set(hits.map((h) => h.name.split(".")[0]));
				if (!prefixes.has("render") || !prefixes.has("github")) {
					throw new Error(
						`expected render + github in search, got ${[...prefixes].join(", ")}`,
					);
				}
			},
		},
	];

	if (analystKey) {
		expectations.push(
			{
				label: "analyst discovers read tools",
				key: analystKey,
				run: async (client) => {
					const hits = await search(client, "^render\\.");
					const readTool = pick(
						hits,
						(h) => h.name.startsWith("render.") && h.mutates === false,
					);
					if (!readTool) {
						throw new Error("analyst should discover render read tools");
					}
				},
			},
			{
				label: "analyst denied write tool schema",
				key: analystKey,
				run: async (client) => {
					const hits = await search(client, "^render\\.create");
					const writeTool = pick(
						hits,
						(h) => h.name.startsWith("render.") && h.mutates === true,
					);
					const target =
						writeTool?.name ??
						"render.create_web_service";
					if (await schemaAllowed(client, target)) {
						throw new Error(`analyst should not view schema for ${target}`);
					}
				},
			},
			{
				label: "analyst denied write tool execution",
				key: analystKey,
				run: async (client) => {
					const adminHits = await search(clientFor(adminKey!), "^render\\.create");
					const writeTool = pick(
						adminHits,
						(h) => h.name.startsWith("render.") && h.mutates === true,
					);
					if (!writeTool) {
						throw new Error("could not find render write tool via admin search");
					}
					if (await callAllowed(client, writeTool.name)) {
						throw new Error(
							`analyst should not execute ${writeTool.name}`,
						);
					}
				},
			},
		);
	}

	if (implementerKey) {
		expectations.push(
			{
				label: "implementer can discover github write tools",
				key: implementerKey,
				run: async (client) => {
					const hits = await search(client, "^github\\.");
					if (!hits.some((h) => h.name.startsWith("github."))) {
						throw new Error("implementer should discover github tools");
					}
				},
			},
			{
				label: "implementer sees no render tools at all",
				key: implementerKey,
				run: async (client) => {
					const hits = await search(client, "^render\\.");
					if (hits.length > 0) {
						throw new Error(
							`implementer cannot execute render tools, so it must not see them; got ${hits.map((h) => h.name).join(", ")}`,
						);
					}
				},
			},
			{
				label: "implementer denied render write execution",
				key: implementerKey,
				run: async (client) => {
					const adminHits = await search(clientFor(adminKey!), "^render\\.create");
					const writeTool = pick(
						adminHits,
						(h) => h.name.startsWith("render.") && h.mutates === true,
					);
					if (!writeTool) {
						throw new Error("could not find render write tool via admin search");
					}
					if (await callAllowed(client, writeTool.name)) {
						throw new Error(
							`implementer should not execute ${writeTool.name}`,
						);
					}
				},
			},
		);
	}

	let passed = 0;
	let failed = 0;
	let skipped = 0;

	for (const test of expectations) {
		if (!test.key) {
			console.log(`SKIP  ${test.label}`);
			skipped++;
			continue;
		}
		try {
			await test.run(clientFor(test.key));
			console.log(`PASS  ${test.label}`);
			passed++;
		} catch (error) {
			console.log(`FAIL  ${test.label}`);
			console.log(`      ${error instanceof Error ? error.message : error}`);
			failed++;
		}
	}

	console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);

	if (!analystKey || !implementerKey) {
		console.log(
			"\nTip: run `npm run rbac:seed-keys`, insert SQL into Postgres, export the keys, then re-run.",
		);
	}

	process.exit(failed > 0 ? 1 : 0);
}

main().catch((error) => {
	console.error(error);
	process.exit(1);
});
