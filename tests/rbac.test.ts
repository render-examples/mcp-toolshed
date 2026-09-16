import { describe, expect, it, vi } from "vitest";
import { canAccess } from "../toolshed/rbac.js";
import type { Caller, ToolDefinition } from "../toolshed/types.js";

const renderList: ToolDefinition = {
	name: "render.list_services",
	description: "List services",
	inputSchema: {},
	mutates: false,
	providerId: "render",
};

const renderCreate: ToolDefinition = {
	name: "render.create_web_service",
	description: "Create service",
	inputSchema: {},
	mutates: true,
	providerId: "render",
};

const githubPr: ToolDefinition = {
	name: "github.create_pull_request",
	description: "Open PR",
	inputSchema: {},
	mutates: true,
	providerId: "github",
};

const analyst: Caller = { id: 1, role: "analyst" };
const implementer: Caller = { id: 2, role: "implementer" };
const admin: Caller = { id: 3, role: "admin" };

describe("rbac", () => {
	it("allows an analyst any non-mutating tool", () => {
		expect(canAccess(analyst, renderList)).toBe(true);
	});

	it("denies an analyst every mutating tool", () => {
		expect(canAccess(analyst, renderCreate)).toBe(false);
		expect(canAccess(analyst, githubPr)).toBe(false);
	});

	it("allows an implementer github tools but no render tools", () => {
		expect(canAccess(implementer, githubPr)).toBe(true);
		expect(canAccess(implementer, renderCreate)).toBe(false);
		expect(canAccess(implementer, renderList)).toBe(false);
	});

	it("allows an admin everything", () => {
		for (const tool of [renderList, renderCreate, githubPr]) {
			expect(canAccess(admin, tool)).toBe(true);
		}
	});

	it("applies the prefix scope to reads as well as mutations", () => {
		// An implementer is denied render.list_services even though it mutates
		// nothing: prefix scope is not a write-only restriction.
		expect(canAccess(implementer, renderList)).toBe(false);
	});

	it("does not special-case admin: a scoped admin rule is obeyed", async () => {
		vi.resetModules();
		vi.doMock("../config/rbac.js", () => ({
			roles: {
				analyst: { allowMutations: false },
				implementer: { prefixes: ["github."], allowMutations: true },
				admin: { prefixes: ["github."], allowMutations: true },
			},
		}));
		const rbac = await import("../toolshed/rbac.js");
		expect(rbac.canAccess(admin, githubPr)).toBe(true);
		expect(rbac.canAccess(admin, renderCreate)).toBe(false);
		vi.doUnmock("../config/rbac.js");
		vi.resetModules();
	});
});
