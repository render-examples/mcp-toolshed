import { createHash } from "node:crypto";
import { roles } from "../config/rbac.js";
import { db } from "./db.js";
import {
	ROLE_NAMES,
	type Caller,
	type CallerScopes,
	type RoleName,
} from "./types.js";

export function hashApiKey(key: string): string {
	return createHash("sha256").update(key).digest("hex");
}

export function parseBearerToken(header: string | undefined): string | null {
	const match = header?.match(/^\s*Bearer[ \t]+(.+?)\s*$/i);
	if (!match) {
		return null;
	}
	const token = match[1]?.trim();
	return token || null;
}

function isRoleName(value: string): value is RoleName {
	return (ROLE_NAMES as readonly string[]).includes(value);
}

/**
 * Key lookups are cached briefly because every MCP request performs one, which
 * otherwise makes Postgres a hard dependency of every call including reads.
 * The cost is that revocation takes effect within the TTL rather than instantly;
 * set TOOLSHED_AUTH_CACHE_TTL_MS=0 to disable and get immediate revocation.
 *
 * Misses are cached too, so an invalid key cannot be used to hammer the database.
 */
const DEFAULT_AUTH_CACHE_TTL_MS = 10_000;
const MAX_AUTH_CACHE_ENTRIES = 1_000;
const callerCache = new Map<string, { caller: Caller | null; expiresAt: number }>();

function authCacheTtlMs(): number {
	const parsed = Number(process.env.TOOLSHED_AUTH_CACHE_TTL_MS);
	return Number.isInteger(parsed) && parsed >= 0
		? parsed
		: DEFAULT_AUTH_CACHE_TTL_MS;
}

/** Exposed for tests and for callers that revoke a key and want it to take effect now. */
export function clearCallerCache(): void {
	callerCache.clear();
}

export async function resolveCaller(
	authorizationHeader: string | undefined,
): Promise<Caller | null> {
	const token = parseBearerToken(authorizationHeader);
	if (!token) {
		return null;
	}

	const ttl = authCacheTtlMs();
	const cacheKey = hashApiKey(token);
	if (ttl > 0) {
		const hit = callerCache.get(cacheKey);
		if (hit && hit.expiresAt > Date.now()) {
			return hit.caller;
		}
		callerCache.delete(cacheKey);
	}

	const caller = await lookupCaller(token);
	if (ttl > 0) {
		if (callerCache.size >= MAX_AUTH_CACHE_ENTRIES) {
			callerCache.clear();
		}
		callerCache.set(cacheKey, { caller, expiresAt: Date.now() + ttl });
	}
	return caller;
}

async function lookupCaller(token: string): Promise<Caller | null> {
	const { rows } = await db().query<{
		id: number;
		role: string;
		label: string | null;
	}>(
		`SELECT id, role, label
		   FROM api_keys
		  WHERE key_hash = $1
		    AND revoked_at IS NULL
		    AND (expires_at IS NULL OR expires_at > now())
		  LIMIT 1`,
		[hashApiKey(token)],
	);
	if (!rows[0]) {
		return null;
	}
	if (!isRoleName(rows[0].role) || !roles[rows[0].role]) {
		console.warn(`api_keys: invalid role "${rows[0].role}" — rejecting key`);
		return null;
	}
	const scopes = await loadScopes(rows[0].id);
	return {
		id: rows[0].id,
		role: rows[0].role,
		label: rows[0].label ?? undefined,
		...(Object.keys(scopes).length ? { scopes } : {}),
	};
}

/**
 * Kept as a separate query rather than folded into a join: this runs once per
 * cache miss, and a legible two-step beats an aggregate nobody wants to edit.
 */
async function loadScopes(apiKeyId: number): Promise<CallerScopes> {
	const { rows } = await db().query<{
		provider_id: string;
		resource_id: string;
	}>(
		`SELECT provider_id, resource_id
		   FROM api_key_scopes
		  WHERE api_key_id = $1`,
		[apiKeyId],
	);
	const scopes: CallerScopes = {};
	for (const row of rows) {
		(scopes[row.provider_id] ??= []).push(row.resource_id);
	}
	return scopes;
}
