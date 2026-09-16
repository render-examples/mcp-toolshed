import { roles, type AccessRule } from "../config/rbac.js";
import type { Caller, ToolDefinition } from "./types.js";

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
 * No role is special-cased. A rule that declares no prefixes matches every
 * tool it is allowed to mutate, which is how `admin` is expressed — so what
 * the config says is what the config does.
 */
function matchesRule(rule: AccessRule, tool: ToolDefinition): boolean {
	if (tool.mutates && !rule.allowMutations) {
		return false;
	}
	if (rule.prefixes?.length) {
		return rule.prefixes.some((prefix) => tool.name.startsWith(prefix));
	}
	return true;
}
