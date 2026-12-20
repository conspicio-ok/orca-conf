const MASK =			"[MASQUÉ]";
const MAX_DEPTH =		32;

const BLOCK_PATTERNS: RegExp[] =
[
	/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

const TOKEN_PATTERNS: RegExp[] =
[
	/\bsk-ant-[A-Za-z0-9_-]{20,}/g,
	/\bsk-[A-Za-z0-9_-]{20,}/g,
	/\bgh[pousr]_[A-Za-z0-9]{36,}/g,
	/\bgithub_pat_[A-Za-z0-9_]{22,}/g,
	/\bglpat-[A-Za-z0-9_-]{20,}/g,
	/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
	/\bAIza[0-9A-Za-z_-]{35}/g,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
	/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g,
	/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
];

const URL_CREDENTIALS =		/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+(@)/gi;
const SECRET_NAME =			"[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|credential)[A-Za-z0-9_.-]*";
const NAMED_QUOTED =		new RegExp(`(${SECRET_NAME}["']?\\s*[:=]\\s*["'])[^"'\\s\\[\\](){}|*\\\\]{8,}(?=["'])`, "gi");
const NAMED_BARE =			new RegExp(`(${SECRET_NAME}\\s*[:=]\\s*)(?=[^\\s"',;()\\[\\]<>{}]*\\d)[^\\s"',;()\\[\\]<>{}]{8,}`, "gi");

export function redactText(text: string): string
{
	let result = text;
	for (const pattern of BLOCK_PATTERNS)
		result = result.replace(pattern, MASK);
	for (const pattern of TOKEN_PATTERNS)
		result = result.replace(pattern, (_match: string, prefix?: string) => `${(typeof prefix === "string") ? prefix : ""}${MASK}`);
	result = result.replace(URL_CREDENTIALS, `$1${MASK}$2`);
	result = result.replace(NAMED_QUOTED, `$1${MASK}`);
	result = result.replace(NAMED_BARE, `$1${MASK}`);
	return result;
}

export function redactValue(value: unknown, depth: number = 0): unknown
{
	if (typeof value === "string")
		return redactText(value);
	if (typeof value !== "object" || value === null)
		return value;
	if (depth >= MAX_DEPTH)
		return MASK;
	if (Array.isArray(value))
	{
		const items: unknown[] = [];
		for (const item of value)
			items.push(redactValue(item, depth + 1));
		return items;
	}
	const copy: Record<string, unknown> = {};
	for (const key of Object.keys(value))
		copy[key] = redactValue((value as Record<string, unknown>)[key], depth + 1);
	return copy;
}
