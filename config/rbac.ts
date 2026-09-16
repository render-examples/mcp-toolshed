import type { RoleName } from "../toolshed/types.js";

export interface AccessRule {
	/** Tool-name prefixes this role may reach. Omit to mean every provider. */
	prefixes?: string[];
	allowMutations: boolean;
}

/**
 * One rule per role, governing both discovery and execution. A caller is never
 * shown a tool it cannot run: a visible-but-denied tool costs it a wasted
 * schema fetch and a denied call, and leaks the catalog to an identity that
 * cannot act on it.
 *
 * Scope is expressed in tool-name prefixes, which are provider identity. The
 * grouping lives here rather than on the tools themselves, because which
 * providers a role may reach is a decision about this deployment, not a fact
 * about any tool.
 */
export const roles: Record<RoleName, AccessRule> = {
	analyst: { allowMutations: false },
	// Everything except Render: an implementer may open a pull request, but
	// provisioning and deploying infrastructure stays with admins.
	implementer: {
		prefixes: ["github.", "slack.", "custom."],
		allowMutations: true,
	},
	admin: { allowMutations: true },
};
