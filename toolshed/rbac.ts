import { roles, type AccessRule } from "../config/rbac.js";
import type { Caller, ToolDefinition } from "./types.js";

const RISK_ORDER: Record<string, number> = { read: 0, write: 1 };

/**
 * The single authorization question: may this caller use this tool? Discovery
 * and execution deliberately share one answer, so search can never surface
 * something a later `tools/call` would reject.
 *
 * Still checked at all three layers — search, schema, and call — because each
 * is reachable independently.
 */
export function canAccess(caller: Caller, tool: ToolDefinition): boolean {
	return matchesRule(roles[caller.role], tool);
}

/**
 * No role is special-cased. A rule that declares neither prefixes nor tags
 * matches everything within its risk ceiling, which is how `admin` is
 * expressed — so what the config says is what the config does.
 */
function matchesRule(rule: AccessRule, tool: ToolDefinition): boolean {
	if (RISK_ORDER[tool.risk] > RISK_ORDER[rule.maxRisk]) {
		return false;
	}
	if (rule.prefixes?.length) {
		return rule.prefixes.some((prefix) => tool.name.startsWith(prefix));
	}
	if (rule.tags?.length) {
		return rule.tags.some((tag) => tool.tags.includes(tag));
	}
	return true;
}
