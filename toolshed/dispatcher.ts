import { canAccess } from "./rbac.js";
import { searchCatalog } from "./search.js";
import type { ToolRegistry } from "./registry.js";
import type { Caller, ToolCallResult, ToolDefinition } from "./types.js";
import { validateToolArguments } from "./validate.js";

export class AccessDeniedError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "AccessDeniedError";
	}
}

export class ToolNotFoundError extends Error {
	constructor(name: string) {
		super(`tool not found: ${name}`);
		this.name = "ToolNotFoundError";
	}
}

/**
 * Roles decide which tools a key may call; scopes decide which resources it may
 * touch with them. Without this, any key that reaches `render.*` can act on
 * every workspace the shared upstream credential can see.
 *
 * A key with no scopes for the tool's provider is unrestricted there, so
 * scoping is opt-in and keys that predate it keep working.
 */
function assertInScope(
	caller: Caller,
	tool: ToolDefinition,
	args: Record<string, unknown>,
): void {
	const allowed = caller.scopes?.[tool.providerId];
	if (!tool.scopeArgument || !allowed?.length) {
		return;
	}
	const value = args[tool.scopeArgument];
	if (typeof value !== "string" || !value) {
		throw new AccessDeniedError(
			`${tool.name} requires ${tool.scopeArgument} because this key is scoped`,
		);
	}
	if (!allowed.includes(value)) {
		// Deliberately does not name the permitted resources.
		throw new AccessDeniedError(
			`this key is not scoped to ${tool.scopeArgument} ${value}`,
		);
	}
}

export class ToolshedDispatcher {
	constructor(private readonly registry: ToolRegistry) {}

	searchTools(pattern: string, caller: Caller, limit?: number) {
		const allowed = this.registry
			.allTools()
			.filter((tool) => canAccess(caller, tool));
		return searchCatalog(allowed, pattern, limit);
	}

	getToolSchema(name: string, caller: Caller): ToolDefinition {
		const tool = this.registry.getTool(name);
		if (!tool) {
			throw new ToolNotFoundError(name);
		}
		if (!canAccess(caller, tool)) {
			throw new AccessDeniedError(`not allowed to view schema for ${name}`);
		}
		return tool;
	}

	/**
	 * Resolve and authorize without executing, so callers can decide whether a
	 * request is permitted before committing anything durable to it. Pass `args`
	 * to include the resource-scope check, which needs them.
	 */
	authorize(
		name: string,
		caller: Caller,
		args?: Record<string, unknown>,
	): ToolDefinition {
		const tool = this.registry.getTool(name);
		if (!tool) {
			throw new ToolNotFoundError(name);
		}
		if (!canAccess(caller, tool)) {
			throw new AccessDeniedError(`not allowed to execute ${name}`);
		}
		if (args) {
			assertInScope(caller, tool, args);
		}
		return tool;
	}

	async callTool(
		name: string,
		args: Record<string, unknown>,
		caller: Caller,
		signal?: AbortSignal,
	): Promise<ToolCallResult> {
		const tool = this.authorize(name, caller, args);
		validateToolArguments(tool, args);
		const provider = this.registry.getProvider(tool.providerId);
		if (!provider) {
			throw new Error(`provider not found: ${tool.providerId}`);
		}
		return provider.callTool(tool, args, { caller, signal });
	}
}
