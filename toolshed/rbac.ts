import { roles, type AccessRule } from "../config/rbac.js";
import type { Caller, RoleName, ToolDefinition } from "./types.js";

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
	return matchesRule(caller.role, roles[caller.role], tool);
}

function matchesRule(
	role: RoleName,
	rule: AccessRule,
	tool: ToolDefinition,
): boolean {
	if (RISK_ORDER[tool.risk] > RISK_ORDER[rule.maxRisk]) {
		return false;
	}
	if (role === "admin") {
		return true;
	}
	if (rule.prefixes?.length) {
		return rule.prefixes.some((prefix) => tool.name.startsWith(prefix));
	}
	if (rule.tags?.length) {
		return rule.tags.some((tag) => tool.tags.includes(tag));
	}
	return true;
}
