import type { ToolshedDispatcher } from "./dispatcher.js";
import { MAX_SEARCH_LIMIT } from "./constants.js";
import { isMetaTool, META_TOOLS } from "./meta-tools.js";
import { InvalidPatternError, type SearchOutcome } from "./search.js";
import type { Caller, ToolCallResult } from "./types.js";
import { validateToolArguments } from "./validate.js";

export type McpToolResponse = {
	content: ToolCallResult["content"];
	isError?: boolean;
	structuredContent?: Record<string, unknown>;
	_meta?: Record<string, unknown>;
};

export async function handleToolCall(
	dispatcher: ToolshedDispatcher,
	caller: Caller,
	name: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<McpToolResponse> {
	const metaTool = META_TOOLS.find((tool) => tool.name === name);
	if (metaTool) {
		validateToolArguments(metaTool, args);
	}

	if (name === "search_tools") {
		const pattern = String(args.pattern ?? "");
		const limit = clampSearchLimit(args.limit);
		let outcome: SearchOutcome;
		try {
			outcome = dispatcher.searchTools(pattern, caller, limit);
		} catch (error) {
			if (error instanceof InvalidPatternError) {
				return toolError(`invalid pattern: ${error.message}`);
			}
			throw error;
		}
		return jsonResult({ results: outcome.results, ...searchNote(outcome) });
	}

	if (name === "get_tool_schema") {
		const toolName = String(args.name ?? "").trim();
		if (!toolName) {
			return toolError("name is required");
		}
		const tool =
			META_TOOLS.find((candidate) => candidate.name === toolName) ??
			dispatcher.getToolSchema(toolName, caller);
		const {
			providerId: _providerId,
			upstreamName: _upstreamName,
			risk,
			tags,
			...mcpTool
		} = tool;
		return jsonResult({
			...mcpTool,
			risk,
			tags,
		});
	}

	if (isMetaTool(name)) {
		return toolError(`unknown meta tool: ${name}`);
	}

	const result = await dispatcher.callTool(name, args, caller, signal);
	return passthroughResult(result);
}

function clampSearchLimit(limit: unknown): number {
	if (typeof limit !== "number" || !Number.isFinite(limit) || limit < 1) {
		return MAX_SEARCH_LIMIT;
	}
	return Math.min(Math.floor(limit), MAX_SEARCH_LIMIT);
}

/**
 * An empty regex result is a correct answer, not a failure, so it is not padded
 * with a catalog dump. It does carry a hint, because an agent that reads "no
 * results" as "no such capability" gives up on work the toolshed can do.
 */
function searchNote(
	outcome: SearchOutcome,
): { note?: string; truncated?: number } {
	if (outcome.results.length === 0) {
		return {
			note: "No tool matched the pattern. Broaden it, or use '.' to list every tool you can access, before concluding the capability is missing.",
		};
	}
	if (outcome.truncated > 0) {
		return {
			truncated: outcome.truncated,
			note: `${outcome.truncated} further match(es) omitted by limit; narrow the pattern or raise limit.`,
		};
	}
	return {};
}

function jsonResult(payload: unknown): McpToolResponse {
	return {
		content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
	};
}

function passthroughResult(result: ToolCallResult): McpToolResponse {
	return result;
}

function toolError(message: string): McpToolResponse {
	return {
		content: [{ type: "text", text: message }],
		isError: true,
	};
}
