import { RE2JS } from "re2js";
import { MAX_SEARCH_LIMIT } from "./constants.js";
import type { SearchResult, ToolDefinition } from "./types.js";

const MAX_PATTERN_LENGTH = 512;

export class InvalidPatternError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "InvalidPatternError";
	}
}

export interface SearchOutcome {
	results: SearchResult[];
	/** Matches the limit cut off, so the agent knows to narrow rather than assume it saw everything. */
	truncated: number;
}

/**
 * Discovery is a single regex over the tool definitions: no scoring, no
 * curated synonyms, no relevance tuning. The caller is a language model that
 * already knows "database" and "Postgres" are the same idea, so it can express
 * that in one pattern better than a ranker or a keyword list can guess it. The
 * tradeoff is that an unmatched pattern returns nothing, which callers must
 * report as "no match" rather than "no such capability".
 *
 * RE2 guarantees linear-time matching, so a caller-supplied pattern cannot
 * stall the shared event loop the way a backtracking engine would.
 */
export function searchCatalog(
	tools: ToolDefinition[],
	pattern: string,
	limit: number = MAX_SEARCH_LIMIT,
): SearchOutcome {
	const compiled = compilePattern(pattern);
	const matched = tools
		.filter((tool) => compiled.matcher(haystack(tool)).find())
		.sort((a, b) => a.name.localeCompare(b.name));

	const capped = Math.min(Math.max(1, Math.floor(limit)), MAX_SEARCH_LIMIT);
	return {
		results: matched.slice(0, capped).map(toResult),
		truncated: Math.max(0, matched.length - capped),
	};
}

/**
 * Serializing every schema on every search is pure waste: tool definitions are
 * rebuilt only when a provider loads, so the text is stable for their lifetime.
 * Keyed weakly so entries disappear with the tools they describe.
 */
const haystacks = new WeakMap<ToolDefinition, string>();

/**
 * The whole definition is searchable, including the serialized input schema,
 * so a pattern can select on parameters — `workspaceId`, `branch` — and not
 * just prose.
 *
 * Fields are newline-separated because RE2's `.` does not cross newlines, so a
 * pattern cannot accidentally match across a name/description boundary.
 */
function haystack(tool: ToolDefinition): string {
	const cached = haystacks.get(tool);
	if (cached !== undefined) {
		return cached;
	}
	const text = [
		tool.name,
		tool.description,
		JSON.stringify(tool.inputSchema),
	].join("\n");
	haystacks.set(tool, text);
	return text;
}

function compilePattern(pattern: string) {
	const trimmed = pattern.trim();
	if (!trimmed) {
		throw new InvalidPatternError("pattern is required and must be non-empty");
	}
	if (trimmed.length > MAX_PATTERN_LENGTH) {
		throw new InvalidPatternError(
			`pattern exceeds ${MAX_PATTERN_LENGTH} characters`,
		);
	}
	try {
		return RE2JS.compile(trimmed, RE2JS.CASE_INSENSITIVE);
	} catch (error) {
		throw new InvalidPatternError(
			error instanceof Error ? error.message : String(error),
		);
	}
}

function toResult(tool: ToolDefinition): SearchResult {
	return {
		name: tool.name,
		description: tool.description,
		mutates: tool.mutates,
	};
}
