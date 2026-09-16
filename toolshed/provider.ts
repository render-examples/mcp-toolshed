import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type {
	InlineProviderConfig,
	InlineToolDefinition,
	McpRemoteProviderConfig,
	McpStdioProviderConfig,
	ProviderConfig,
	ProviderStatus,
	ResolvedProvider,
	ToolDefinition,
} from "./types.js";
import {
	ProviderBusyError,
	ProviderGate,
	ProviderQueueTimeoutError,
} from "./gate.js";

/**
 * Independent HTTP calls, so they need no serialization. Only stdio does,
 * because one child process owns stdin and stdout.
 */
const DEFAULT_NETWORK_CONCURRENCY = 8;
const STDIO_CONCURRENCY = 1;
import { McpRemoteClient } from "./mcp-client.js";
import { McpStdioClient } from "./stdio-client.js";

export function defineMcpRemoteProvider(
	config: Omit<McpRemoteProviderConfig, "type">,
): McpRemoteProviderConfig {
	return { ...config, type: "mcp-remote" };
}

export function defineMcpStdioProvider(
	config: Omit<McpStdioProviderConfig, "type">,
): McpStdioProviderConfig {
	return { ...config, type: "mcp-stdio" };
}

type InlineToolInput = Omit<InlineToolDefinition, "providerId">;

export function defineInlineProvider(
	config: Omit<InlineProviderConfig, "type" | "tools"> & {
		tools: InlineToolInput[];
	},
): InlineProviderConfig {
	return {
		...config,
		type: "inline",
		tools: config.tools.map((tool) => ({
			...tool,
			providerId: config.id,
		})),
	};
}

export function tool(definition: InlineToolInput): InlineToolInput {
	return definition;
}

function prefixName(prefix: string, name: string): string {
	return name.startsWith(`${prefix}.`) ? name : `${prefix}.${name}`;
}

export function mapUpstreamTools(
	config: McpRemoteProviderConfig | McpStdioProviderConfig,
	upstream: Tool[],
): ToolDefinition[] {
	const allowed: ToolDefinition[] = [];
	for (const upstreamTool of upstream) {
		const policy = config.toolPolicy[upstreamTool.name];
		if (!policy) {
			console.warn(
				`provider ${config.id}: ignoring unapproved upstream tool ${upstreamTool.name}`,
			);
			continue;
		}
		allowed.push({
			...upstreamTool,
			name: prefixName(config.toolPrefix, upstreamTool.name),
			description: policy.description ?? upstreamTool.description ?? "",
			inputSchema: requireArguments(
				upstreamTool.inputSchema,
				policy.requiredArguments,
			),
			mutates: policy.mutates,
			...(policy.scopeArgument
				? { scopeArgument: policy.scopeArgument }
				: {}),
			...(policy.redactPaths?.length
				? { redactPaths: [...policy.redactPaths] }
				: {}),
			providerId: config.id,
			upstreamName: upstreamTool.name,
		});
	}
	return allowed;
}

function requireArguments(
	inputSchema: Tool["inputSchema"],
	requiredArguments: string[] | undefined,
): Tool["inputSchema"] {
	if (!requiredArguments?.length) {
		return inputSchema;
	}
	const existing = Array.isArray(inputSchema.required)
		? inputSchema.required.filter(
				(value): value is string => typeof value === "string",
			)
		: [];
	return {
		...inputSchema,
		required: [...new Set([...existing, ...requiredArguments])],
	};
}

export async function resolveProvider(
	config: ProviderConfig,
	signal?: AbortSignal,
): Promise<ResolvedProvider | null> {
	if (config.enabled && !config.enabled()) {
		console.log(`provider ${config.id}: disabled (missing config)`);
		return null;
	}

	const gate = new ProviderGate({
		maxConcurrent:
			config.maxConcurrent ??
			(config.type === "mcp-stdio"
				? STDIO_CONCURRENCY
				: DEFAULT_NETWORK_CONCURRENCY),
	});
	let healthy = true;
	let error: string | undefined;
	let toolCount = 0;

	let missingUpstream: string[] = [];
	const status = (): ProviderStatus => ({
		id: config.id,
		configured: true,
		healthy,
		toolCount,
		...(error ? { error } : {}),
		...(missingUpstream.length ? { missingUpstream } : {}),
	});
	const run = async <T>(
		fn: (signal: AbortSignal) => Promise<T>,
		externalSignal?: AbortSignal,
	): Promise<T> => {
		try {
			const result = await gate.run(fn, {
				timeoutMs: config.timeoutMs,
				queueTimeoutMs: config.queueTimeoutMs,
				signal: externalSignal,
			});
			healthy = true;
			error = undefined;
			return result;
		} catch (cause) {
			// Saturation and caller cancellation say nothing about whether the
			// provider itself is working, so they must not mark it unhealthy.
			if (
				!(cause instanceof ProviderBusyError) &&
				!(cause instanceof ProviderQueueTimeoutError) &&
				!(cause instanceof DOMException && cause.name === "AbortError")
			) {
				healthy = false;
				error = cause instanceof Error ? cause.message : String(cause);
			}
			throw cause;
		}
	};

	if (config.type === "inline") {
		await config.initialize?.(signal);
		toolCount = config.tools.length;
		return {
			config,
			tools: config.tools,
			callTool: (tool, args, ctx) =>
				run(async (signal) => {
					const inline = config.tools.find((t) => t.name === tool.name);
					if (!inline) {
						throw new Error(`inline tool not found: ${tool.name}`);
					}
					return inline.handler(args, { ...ctx, signal });
				}, ctx.signal),
			status,
			...(config.initialize
				? {
						probe: (probeSignal?: AbortSignal) =>
							run((gateSignal) =>
								config.initialize!(combineSignals(gateSignal, probeSignal)),
							),
					}
				: {}),
		};
	}

	if (config.type === "mcp-remote") {
		const client = McpRemoteClient.fromConfig(config);
		const upstream = await client.listTools(signal);
		const tools = mapUpstreamTools(config, upstream);
		toolCount = tools.length;
		return {
			config,
			tools,
			callTool: (tool, args, ctx) =>
				run(async (signal) => {
					const upstreamName = tool.upstreamName ?? tool.name;
					return client.callTool(upstreamName, args, signal);
				}, ctx.signal),
			status,
			probe: (probeSignal) =>
				run(async (gateSignal) => {
					const current = await client.listTools(
						combineSignals(gateSignal, probeSignal),
					);
					missingUpstream = detectDrift(tools, current);
				}),
		};
	}

	const client = new McpStdioClient(config);
	const upstream = await client.listTools(signal);
	const tools = mapUpstreamTools(config, upstream);
	toolCount = tools.length;
	return {
		config,
		tools,
		callTool: (tool, args, ctx) =>
			run(async (signal) => {
				const upstreamName = tool.upstreamName ?? tool.name;
				return client.callTool(upstreamName, args, signal);
			}, ctx.signal),
		status,
		probe: (probeSignal) =>
			run(async (gateSignal) => {
				const current = await client.listTools(
					combineSignals(gateSignal, probeSignal),
				);
				missingUpstream = detectDrift(tools, current);
			}),
		shutdown: () => client.close(),
	};
}

/**
 * Approved tools that upstream has since renamed or removed. Surfaced on
 * /health so an operator can redeploy, rather than mutating a live catalog.
 */
function detectDrift(approved: ToolDefinition[], upstream: Tool[]): string[] {
	const available = new Set(upstream.map((tool) => tool.name));
	return approved
		.filter((tool) => !available.has(tool.upstreamName ?? tool.name))
		.map((tool) => tool.name)
		.sort();
}

function combineSignals(
	first: AbortSignal,
	second?: AbortSignal,
): AbortSignal {
	return second ? AbortSignal.any([first, second]) : first;
}
