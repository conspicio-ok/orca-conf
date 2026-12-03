import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const LOGSEQ_URL =	process.env.LOGSEQ_URL ?? "http://127.0.0.1:12315";
const TOKEN_PATH =	join(homedir(), ".config/agents/LOGSEQ_API_KEY");

export const HEADING_PROPERTY =	"logseq.property/heading";
export const LANG_PROPERTY =	"logseq.property.code/lang";
export const ORDER_PROPERTY =	"logseq.property/order-list-type";
export const DELETED_PROPERTY =	"logseq.property/deleted-at";
const DISPLAY_TYPE_PROPERTY =	"logseq.property.node/display-type";
export const UUID_LINK =		/\[\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]\]/i;

export interface block
{
	uuid:			string;
	title:			string;
	children:		block[];
	heading?:		number;
	displayType?:	string;
	lang?:			string;
}

export async function callLogseq(method: string, args: unknown[], signal?: AbortSignal): Promise<any>
{
	const token = (await readFile(TOKEN_PATH)).toString().trim();
	const res = await fetch(`${LOGSEQ_URL}/api`,
	{
		method:		"POST",
		headers:
		{
			"Content-Type":		"application/json",
			"Authorization":	`Bearer ${token}`,
		},
		body:		JSON.stringify({ method, args }),
		signal,
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const text = await res.text();
	if (text.trim() === "")
		return null;
	const data = JSON.parse(text);
	if (data !== null && typeof data === "object" && "error" in data)
		throw new Error(`Logseq ${method} : ${data.error}`);
	return data;
}

function normalize(raw: any): block
{
	const children: block[] = [];
	for (const child of raw.children ?? [])
		children.push(normalize(child));
	return (
	{
		uuid:			raw.uuid,
		title:			raw.title ?? "",
		children,
		heading:		raw[`:${HEADING_PROPERTY}`],
		displayType:	raw[`:${DISPLAY_TYPE_PROPERTY}`],
		lang:			raw[`:${LANG_PROPERTY}`],
	});
}

export async function resolveLinks(text: string, signal?: AbortSignal, cache: Map<string, string | null> = new Map()): Promise<string>
{
	const pattern = new RegExp(UUID_LINK.source, "gi");
	let result = "";
	let last = 0;
	for (const match of text.matchAll(pattern))
	{
		const uuid = match[1];
		if (!cache.has(uuid))
		{
			let name: string | null = null;
			try
			{
				const entity = await callLogseq("logseq.Editor.getPage", [uuid], signal);
				if (entity !== null && entity[`:${DELETED_PROPERTY}`] === undefined)
					name = entity.title ?? entity.originalName ?? null;
			}
			catch
			{
			}
			cache.set(uuid, (name !== "") ? name : null);
		}
		const title = cache.get(uuid);
		result += text.slice(last, match.index);
		result += (title === null) ? match[0] : `[[${title}]]`;
		last = match.index + match[0].length;
	}
	return result + text.slice(last);
}

async function resolveTree(blocks: block[], signal: AbortSignal | undefined, cache: Map<string, string | null>): Promise<void>
{
	for (const item of blocks)
	{
		if (item.displayType !== "code")
			item.title = await resolveLinks(item.title, signal, cache);
		await resolveTree(item.children, signal, cache);
	}
}

export async function getTree(page: string, signal?: AbortSignal): Promise<block[]>
{
	const raw = await callLogseq("logseq.Editor.getPageBlocksTree", [page], signal);
	const tree: block[] = [];
	for (const item of raw ?? [])
		tree.push(normalize(item));
	await resolveTree(tree, signal, new Map());
	return tree;
}
