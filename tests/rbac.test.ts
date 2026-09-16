import { describe, expect, it, vi } from "vitest";
import { canAccess } from "../toolshed/rbac.js";
import type { Caller, ToolDefinition } from "../toolshed/types.js";

const renderList: ToolDefinition = {
	name: "render.list_services",
	description: "List services",
	inputSchema: {},
	risk: "read",
	tags: ["deploy"],
	providerId: "render",
};

const renderCreate: ToolDefinition = {
	name: "render.create_web_service",
	description: "Create service",
	inputSchema: {},
	risk: "write",
	tags: ["deploy"],
	providerId: "render",
};

const githubPr: ToolDefinition = {
	name: "github.create_pull_request",
	description: "Open PR",
	inputSchema: {},
	risk: "write",
	tags: ["code"],
	providerId: "github",
};

const analyst: Caller = { id: 1, role: "analyst" };
const implementer: Caller = { id: 2, role: "implementer" };
const admin: Caller = { id: 3, role: "admin" };

describe("rbac", () => {
	it("allows an analyst read tools in its tags", () => {
		expect(canAccess(analyst, renderList)).toBe(true);
	});

	it("denies an analyst any write tool", () => {
		expect(canAccess(analyst, renderCreate)).toBe(false);
		expect(canAccess(analyst, githubPr)).toBe(false);
	});

	it("allows an implementer code tools but no render tools", () => {
		expect(canAccess(implementer, githubPr)).toBe(true);
		expect(canAccess(implementer, renderCreate)).toBe(false);
		expect(canAccess(implementer, renderList)).toBe(false);
	});

	it("allows an admin everything", () => {
		for (const tool of [renderList, renderCreate, githubPr]) {
			expect(canAccess(admin, tool)).toBe(true);
		}
	});

	it("honours prefix rules, which no shipped role uses but forks will", async () => {
		vi.resetModules();
		vi.doMock("../config/rbac.js", () => ({
			roles: {
				analyst: { prefixes: ["render."], maxRisk: "read" },
				implementer: { tags: ["code"], maxRisk: "write" },
				admin: { maxRisk: "write" },
			},
		}));
		const rbac = await import("../toolshed/rbac.js");
		expect(rbac.canAccess(analyst, renderList)).toBe(true);
		expect(rbac.canAccess(analyst, githubPr)).toBe(false);
		vi.doUnmock("../config/rbac.js");
		vi.resetModules();
	});

	it("does not special-case admin: a scoped admin rule is obeyed", async () => {
		vi.resetModules();
		vi.doMock("../config/rbac.js", () => ({
			roles: {
				analyst: { tags: ["deploy"], maxRisk: "read" },
				implementer: { tags: ["code"], maxRisk: "write" },
				admin: { tags: ["code"], maxRisk: "write" },
			},
		}));
		const rbac = await import("../toolshed/rbac.js");
		expect(rbac.canAccess(admin, githubPr)).toBe(true);
		expect(rbac.canAccess(admin, renderCreate)).toBe(false);
		vi.doUnmock("../config/rbac.js");
		vi.resetModules();
	});
});
