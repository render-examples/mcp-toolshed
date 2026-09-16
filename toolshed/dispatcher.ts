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
	 * request is permitted before committing anything durable to it.
	 */
	authorize(name: string, caller: Caller): ToolDefinition {
		const tool = this.registry.getTool(name);
		if (!tool) {
			throw new ToolNotFoundError(name);
		}
		if (!canAccess(caller, tool)) {
			throw new AccessDeniedError(`not allowed to execute ${name}`);
		}
		return tool;
	}

	async callTool(
		name: string,
		args: Record<string, unknown>,
		caller: Caller,
		signal?: AbortSignal,
	): Promise<ToolCallResult> {
		const tool = this.authorize(name, caller);
		validateToolArguments(tool, args);
		const provider = this.registry.getProvider(tool.providerId);
		if (!provider) {
			throw new Error(`provider not found: ${tool.providerId}`);
		}
		return provider.callTool(tool, args, { caller, signal });
	}
}
