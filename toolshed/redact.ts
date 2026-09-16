const SENSITIVE_KEY =
	/(token|secret|password|passphrase|authorization|api[_-]?key|credential|private[_-]?key|access[_-]?key|database[_-]?url|connection[_-]?string|webhook[_-]?url|cookie)/i;
const SECRET_NAME_FIELD = /^(key|name)$/i;
const SECRET_VALUE_FIELD = /^(value|val)$/i;
const DEFAULT_MAX_STRING_LENGTH = 10_000;
const REDACTED = "[REDACTED]";

export interface RedactOptions {
	/**
	 * Argument paths that are always redacted, declared per tool in the policy
	 * manifest. The key-name heuristic below is a denylist and misses anything
	 * that does not read as a secret — `STRIPE_KEY`, `SENTRY_DSN` — so tools
	 * whose arguments are secret-bearing by definition say so explicitly.
	 *
	 * Syntax: dot-separated keys, with `[]` marking an array to map over.
	 * Example: `envVars[].value`.
	 */
	paths?: string[];
	maxStringLength?: number;
}

export function redactArguments(
	args: Record<string, unknown>,
	options: RedactOptions = {},
): Record<string, unknown> {
	const redacted = redactValue(
		args,
		new WeakSet(),
		options.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH,
	) as Record<string, unknown>;
	for (const path of options.paths ?? []) {
		applyPath(redacted, parsePath(path));
	}
	return redacted;
}

interface PathSegment {
	key: string;
	array: boolean;
}

function parsePath(path: string): PathSegment[] {
	return path
		.split(".")
		.filter(Boolean)
		.map((raw) => ({
			key: raw.endsWith("[]") ? raw.slice(0, -2) : raw,
			array: raw.endsWith("[]"),
		}));
}

function applyPath(node: unknown, segments: PathSegment[]): void {
	if (!node || typeof node !== "object" || segments.length === 0) {
		return;
	}
	const [head, ...rest] = segments;
	if (!head) {
		return;
	}
	const record = node as Record<string, unknown>;
	if (!(head.key in record)) {
		return;
	}

	if (head.array) {
		const list = record[head.key];
		if (!Array.isArray(list)) {
			return;
		}
		for (let index = 0; index < list.length; index++) {
			if (rest.length === 0) {
				list[index] = REDACTED;
			} else {
				applyPath(list[index], rest);
			}
		}
		return;
	}

	if (rest.length === 0) {
		record[head.key] = REDACTED;
		return;
	}
	applyPath(record[head.key], rest);
}

function redactValue(
	value: unknown,
	seen: WeakSet<object>,
	maxStringLength: number,
): unknown {
	if (typeof value === "string") {
		return value.length > maxStringLength
			? `${value.slice(0, maxStringLength)}…[TRUNCATED]`
			: value;
	}
	if (!value || typeof value !== "object") {
		return value;
	}
	if (seen.has(value)) {
		return "[CIRCULAR]";
	}
	seen.add(value);
	if (Array.isArray(value)) {
		return value.map((item) => redactValue(item, seen, maxStringLength));
	}

	const record = value as Record<string, unknown>;
	const namedSecret = Object.entries(record).some(
		([key, candidate]) =>
			SECRET_NAME_FIELD.test(key) &&
			typeof candidate === "string" &&
			SENSITIVE_KEY.test(candidate),
	);
	const out: Record<string, unknown> = {};
	for (const [key, candidate] of Object.entries(record)) {
		out[key] =
			SENSITIVE_KEY.test(key) || (namedSecret && SECRET_VALUE_FIELD.test(key))
				? REDACTED
				: redactValue(candidate, seen, maxStringLength);
	}
	return out;
}
