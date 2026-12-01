import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const LOGSEQ_URL =	process.env.LOGSEQ_URL ?? "http://127.0.0.1:12315";
const TOKEN_PATH =	join(homedir(), ".config/agents/LOGSEQ_API_KEY");

export const HEADING_PROPERTY =	"logseq.property/heading";
export const LANG_PROPERTY =	"logseq.property.code/lang";
export const DELETED_PROPERTY =	"logseq.property/deleted-at";
const DISPLAY_TYPE_PROPERTY =	"logseq.property.node/display-type";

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

export async function getTree(page: string, signal?: AbortSignal): Promise<block[]>
{
	const raw = await callLogseq("logseq.Editor.getPageBlocksTree", [page], signal);
	const tree: block[] = [];
	for (const item of raw ?? [])
		tree.push(normalize(item));
	return tree;
}
