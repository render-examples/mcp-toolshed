import type {
	CallToolResult,
	Tool,
} from "@modelcontextprotocol/sdk/types.js";

export type RoleName = "analyst" | "implementer" | "admin";

/**
 * Provider id → resource ids this caller may act on. A provider absent from the
 * map is unrestricted; scoping is opt-in per key.
 */
export type CallerScopes = Record<string, string[]>;

export interface Caller {
	id: number;
	role: RoleName;
	label?: string;
	scopes?: CallerScopes;
}

export type ToolDefinition = Omit<Tool, "description" | "inputSchema"> & {
	description: string;
	inputSchema: Record<string, unknown>;
	/** True when the tool changes state upstream. Drives the RBAC ceiling and the audit-durability requirement. */
	mutates: boolean;
	/** Argument naming the resource this call acts on, checked against caller scopes. */
	scopeArgument?: string;
	/** Argument paths always redacted before audit storage. See {@link RedactOptions}. */
	redactPaths?: string[];
	providerId: string;
	/** Original tool name on the upstream MCP server (unprefixed). */
	upstreamName?: string;
};

export type ToolCallResult = CallToolResult;

/**
 * What the toolshed asserts about an upstream tool that upstream cannot be
 * trusted to state: that it is approved at all, whether it mutates, how it
 * must be scoped, and where its arguments carry secrets. These are facts about
 * the tool, fixed once reviewed. Which identities may reach it is a separate
 * question, answered by {@link ../config/rbac.js}.
 */
export interface ToolPolicy {
	mutates: boolean;
	/**
	 * The argument that names the resource this tool acts on, such as
	 * `workspaceId`. Which resources a given key may touch lives on the key;
	 * which argument identifies one is a fact about the tool, so it lives here.
	 * Pair with `requiredArguments` so it can never be omitted.
	 */
	scopeArgument?: string;
	/** Replaces the upstream description when it is absent or unhelpful. */
	description?: string;
	/**
	 * Argument paths always redacted before audit storage, for tools whose
	 * arguments carry secrets by definition. The key-name heuristic cannot
	 * catch `STRIPE_KEY` or `SENTRY_DSN`; this does. Syntax: `envVars[].value`.
	 */
	redactPaths?: string[];
	/** Arguments that must be present even when the upstream schema marks them optional. */
	requiredArguments?: string[];
}

export type ToolPolicyManifest = Record<string, ToolPolicy>;

export interface ToolHandlerContext {
	caller: Caller;
	signal?: AbortSignal;
}

export interface InlineToolDefinition extends ToolDefinition {
	handler: (
		args: Record<string, unknown>,
		ctx: ToolHandlerContext,
	) => Promise<ToolCallResult>;
}

export interface BaseProviderConfig {
	id: string;
	toolPrefix: string;
	/** Maximum time a provider tool call may run before it is cancelled. */
	timeoutMs?: number;
	/** How long a call may wait for a free slot before giving up un-dispatched. */
	queueTimeoutMs?: number;
	/**
	 * Calls this provider may run at once. Defaults to 1 for stdio, where a
	 * single child process owns the pipe, and to a higher value for remote and
	 * inline providers, whose calls are independent HTTP requests.
	 */
	maxConcurrent?: number;
	/** Return false to skip loading this provider (e.g. missing env). */
	enabled?: () => boolean;
}

export interface McpRemoteProviderConfig extends BaseProviderConfig {
	type: "mcp-remote";
	url: string;
	/** Exact upstream tool allowlist. Unlisted tools are not registered. */
	toolPolicy: ToolPolicyManifest;
	auth?: {
		header: string;
		env: string;
		prefix?: string;
	};
}

export interface McpStdioProviderConfig extends BaseProviderConfig {
	type: "mcp-stdio";
	command: string;
	args: string[];
	env: Record<string, string>;
	/** Exact upstream tool allowlist. Unlisted tools are not registered. */
	toolPolicy: ToolPolicyManifest;
}

export interface InlineProviderConfig extends BaseProviderConfig {
	type: "inline";
	tools: InlineToolDefinition[];
	initialize?: (signal?: AbortSignal) => Promise<void>;
}

export type ProviderConfig =
	| McpRemoteProviderConfig
	| McpStdioProviderConfig
	| InlineProviderConfig;

export interface ResolvedProvider {
	config: ProviderConfig;
	tools: ToolDefinition[];
	callTool: (
		tool: ToolDefinition,
		args: Record<string, unknown>,
		ctx: ToolHandlerContext,
	) => Promise<ToolCallResult>;
	status: () => ProviderStatus;
	probe?: (signal?: AbortSignal) => Promise<void>;
	shutdown?: () => Promise<void>;
}

export interface ProviderStatus {
	id: string;
	configured: boolean;
	healthy: boolean;
	toolCount: number;
	error?: string;
	/**
	 * Approved tools the provider no longer exposes upstream. Reported, never
	 * acted on: the catalog is fixed at boot so it cannot change under a running
	 * agent, and these calls fail at the provider until someone redeploys.
	 */
	missingUpstream?: string[];
}

export const ROLE_NAMES: readonly RoleName[] = [
	"analyst",
	"implementer",
	"admin",
];

export interface SearchResult {
	name: string;
	description: string;
	mutates: boolean;
}
