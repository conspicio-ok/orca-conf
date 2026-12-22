import { realpathSync } from "node:fs";
import { homedir } from "node:os";

const SENSITIVE =
[
	/\.env$/,
	/(^|\/)\.env\.(?!example$)[^/]*$/,
	/(^|\/)secrets(\/|$)/,
	/(^|\/)\.ssh(\/|$)/,
	/(^|\/)\.gnupg(\/|$)/,
	/(^|\/)\.config\/agents(\/|$)/,
	/(^|\/)\.config\/opencode\/service\.json$/,
	/(^|\/)\.netrc$/,
	/(^|\/)\.npmrc$/,
	/\.(pem|key)$/,
];
const TOKEN_SEPARATORS = /[\s"'=;|&<>(),]+/;

function expandHome(target: string): string
{
	if (target === "~" || target === "$HOME")
		return homedir();
	if (target.startsWith("~/"))
		return homedir() + target.slice(1);
	if (target.startsWith("$HOME/"))
		return homedir() + target.slice(5);
	return target;
}

function resolveReal(target: string): string | null
{
	try
	{
		return realpathSync(target);
	}
	catch
	{
		return null;
	}
}

function matches(candidate: string): boolean
{
	for (const pattern of SENSITIVE)
	{
		if (pattern.test(candidate))
			return true;
	}
	return false;
}

export function isSensitive(target: string): boolean
{
	const expanded = expandHome(target);
	if (matches(expanded))
		return true;
	const real = resolveReal(expanded);
	return real !== null && matches(real);
}

export function commandTouchesSensitive(command: string): boolean
{
	for (const token of command.split(TOKEN_SEPARATORS))
	{
		if (token !== "" && isSensitive(token))
			return true;
	}
	return false;
}
