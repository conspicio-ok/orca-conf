import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

const NAMESPACE =		"ed";
const OPTIONS =			{ namespace: NAMESPACE, codemode: false };
const ACTION =			"ed_bench";
const BENCH_DIR =		"/tmp/ed-bench";
const TIMEOUT_MS =		300000;
const MAX_BUFFER =		10 * 1024 * 1024;
const DNS_DIR =			"/run/systemd/resolve";
const HIDDEN_DIRS =		["/home", "/root", "/run", "/mnt", "/media"];
const FILE_NAME =		/^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FORBIDDEN_RO =	/(^|\/)(\.ssh|\.gnupg|\.claude|\.env[^/]*)(\/|$)|\/\.config\/opencode(\/|$)/;

interface result
{
	code:		number;
	stdout:		string;
	stderr:		string;
}

function checkRo(path: string): string
{
	if (!isAbsolute(path))
		throw new Error(`Chemin ro non absolu : ${path}`);
	const resolved = resolve(path);
	if (resolved === "/" || `${homedir()}/`.startsWith(`${resolved}/`))
		throw new Error(`Chemin ro trop large : ${resolved}`);
	if (FORBIDDEN_RO.test(resolved))
		throw new Error(`Chemin ro refusé : ${resolved}`);
	if (!existsSync(resolved))
		throw new Error(`Chemin ro introuvable : ${resolved}`);
	return resolved;
}

async function writeFiles(files: Record<string, unknown>): Promise<void>
{
	for (const name of Object.keys(files))
	{
		if (!FILE_NAME.test(name))
			throw new Error(`Nom de fichier refusé : ${name}`);
		if (typeof files[name] !== "string")
			throw new Error(`Contenu non textuel : ${name}`);
	}
	for (const name of Object.keys(files))
		await writeFile(`${BENCH_DIR}/${name}`, files[name] as string);
}

function buildArgs(command: string[], net: boolean, ro: string[]): string[]
{
	const args =
	[
		"--unshare-all", "--die-with-parent", "--new-session",
		"--ro-bind", "/", "/",
	];
	for (const path of HIDDEN_DIRS)
	{
		if (existsSync(path))
			args.push("--tmpfs", path);
	}
	args.push("--tmpfs", "/tmp", "--dev", "/dev", "--proc", "/proc", "--bind", BENCH_DIR, BENCH_DIR);
	if (net)
	{
		args.push("--share-net");
		if (existsSync(DNS_DIR))
			args.push("--ro-bind", DNS_DIR, DNS_DIR);
	}
	for (const path of ro)
		args.push("--ro-bind", path, path);
	args.push("--clearenv", "--setenv", "HOME", `${BENCH_DIR}/home`, "--setenv", "PATH", "/usr/local/bin:/usr/bin:/bin", "--setenv", "LANG", "C.UTF-8", "--chdir", BENCH_DIR, "--");
	args.push(...command);
	return args;
}

function run(args: string[], signal: AbortSignal | undefined): Promise<result>
{
	return new Promise((resolvePromise, reject) =>
	{
		execFile("bwrap", args, { timeout: TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: MAX_BUFFER, encoding: "utf8", env: { PATH: "/usr/local/bin:/usr/bin:/bin" }, signal }, (err: any, stdout: string, stderr: string) =>
		{
			if (err === null)
			{
				resolvePromise({ code: 0, stdout, stderr });
				return;
			}
			if (err.code === "ENOENT")
			{
				reject(new Error("bwrap introuvable : bench refusé"));
				return;
			}
			if (err.killed === true)
			{
				reject(new Error(`Bench interrompu (délai de ${TIMEOUT_MS / 1000} s ou annulation)`));
				return;
			}
			if (typeof err.code !== "number")
			{
				reject(new Error(`Bench impossible : ${err.message}`));
				return;
			}
			resolvePromise({ code: err.code, stdout, stderr });
		});
	});
}

export default
{
	id: "ed-bench",
	async setup(ctx: any)
	{
		await ctx.tool.transform((editor: any) =>
		{
			editor.namespace({ name: NAMESPACE, description: "Exécution confinée pour les benchs d'Ed" });
			editor.add(
			{
				name:			"bench",
				description:	`Lance une commande dans un bac à sable : système en lecture seule, écriture dans ${BENCH_DIR} seulement, réseau coupé sauf net=true, ${TIMEOUT_MS / 1000} s maximum. command est un argv sans shell (["sh", "-c", "..."] pour un shell). files associe des noms de fichier simples à leur contenu, écrits dans le dossier de bench avant l'exécution. ro liste des chemins absolus rendus lisibles : sans ro, aucun fichier du dépôt n'existe dans le bac à sable.`,
				input:
				{
					type:					"object",
					properties:
					{
						command:	{ type: "array", items: { type: "string" }, minItems: 1 },
						net:		{ type: "boolean" },
						ro:			{ type: "array", items: { type: "string" } },
						files:		{ type: "object", additionalProperties: { type: "string" } },
					},
					required:				["command"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const command: string[] = input.command;
					const ro: string[] = [];
					for (const path of (input.ro ?? []))
						ro.push(checkRo(path));
					await ctx.permission.assert(
					{
						sessionID:	context.sessionID,
						agent:		context.agent,
						source:		{ type: "tool", messageID: context.messageID, id: context.id },
						action:		ACTION,
						resources:	[command[0]],
					});
					await mkdir(`${BENCH_DIR}/home`, { recursive: true });
					await writeFiles(input.files ?? {});
					const outcome = await run(buildArgs(command, input.net === true, ro), context.signal);
					return { content: `code de sortie : ${outcome.code}\n--- stdout ---\n${outcome.stdout}\n--- stderr ---\n${outcome.stderr}` };
				},
			});
		});
	},
};
