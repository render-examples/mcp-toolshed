import type { RoleName, Risk } from "../toolshed/types.js";

export interface AccessRule {
	tags?: string[];
	prefixes?: string[];
	maxRisk: Risk;
}

const WORKING_TAGS = ["deploy", "code", "support", "comms", "knowledge"];

/**
 * One rule per role, governing both discovery and execution. A caller is never
 * shown a tool it cannot run: a visible-but-denied tool costs it a wasted
 * schema fetch and a denied call, and leaks the catalog to an identity that
 * cannot act on it.
 */
export const roles: Record<RoleName, AccessRule> = {
	analyst: { tags: WORKING_TAGS, maxRisk: "read" },
	implementer: {
		tags: ["code", "support", "comms", "knowledge"],
		maxRisk: "write",
	},
	admin: { maxRisk: "write" },
};
