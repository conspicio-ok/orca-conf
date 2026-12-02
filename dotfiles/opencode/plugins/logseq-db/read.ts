import { DELETED_PROPERTY, callLogseq, getTree, resolveLinks } from "./logseq";
import type { block } from "./logseq";
import { toMarkdown } from "./markdown";

const MAX_RESULTS =		30;
const SEARCH_QUERY =	"[:find ?u ?t ?pt :in $ ?p :where [?b :block/title ?t] [?b :block/page ?pg] [?pg :block/title ?pt] (not [?pg :logseq.property/deleted-at]) [?b :block/uuid ?u] [(re-pattern ?p) ?re] [(re-find ?re ?t)]]";

function splitPath(path: string): string[]
{
	const segments: string[] = [];
	for (const part of path.split(" > "))
		segments.push(part.trim());
	return segments;
}

export function parsePath(path: string): { page: string; segments: string[] }
{
	const segments = splitPath(path);
	const page = segments[0];
	if (page === "") throw new Error("Chemin vide");
	return (
	{
		page,
		segments:	segments.slice(1),
	});
}

export async function requirePage(page: string, signal?: AbortSignal): Promise<void>
{
	const found = await callLogseq("logseq.Editor.getPage", [page], signal);
	if (found === null || found[`:${DELETED_PROPERTY}`] !== undefined) throw new Error(`Page introuvable : « ${page} »`);
}

async function getPageTree(page: string, signal?: AbortSignal): Promise<block[]>
{
	await requirePage(page, signal);
	return await getTree(page, signal);
}

function levelTitles(blocks: block[]): string
{
	const titles: string[] = [];
	for (const item of blocks)
	{
		if (item.displayType === "code")
			continue;
		titles.push(`« ${item.title} »`);
	}
	if (titles.length === 0)
		return "aucun";
	return titles.join(", ");
}

export function titled(blocks: block[], title: string): block[]
{
	const matches: block[] = [];
	for (const item of blocks)
	{
		if (item.title === title)
			matches.push(item);
	}
	return matches;
}

function pick(level: block[], parent: string, segment: string): block
{
	const matches = titled(level, segment);
	if (matches.length !== 1)
	{
		const reason = (matches.length === 0) ? "Aucun bloc" : "Plusieurs blocs";
		throw new Error(`${reason} « ${segment} » sous « ${parent} ». Titres disponibles : ${levelTitles(level)}`);
	}
	return matches[0];
}

export function findBlock(tree: block[], page: string, segments: string[]): block
{
	let parent = page;
	let found = pick(tree, parent, segments[0]);
	for (let i = 1; i < segments.length; i++)
	{
		parent = `${parent} > ${segments[i - 1]}`;
		found = pick(found.children, parent, segments[i]);
	}
	return found;
}

function locate(blocks: block[], uuid: string, ancestors: string[]): string[] | null
{
	for (const item of blocks)
	{
		if (item.uuid === uuid)
			return ancestors;
		const next = (item.heading !== undefined) ? [...ancestors, item.title] : ancestors;
		const found = locate(item.children, uuid, next);
		if (found !== null)
			return found;
	}
	return null;
}

export async function search(query: string, signal?: AbortSignal): Promise<string>
{
	if (query.trim() === "") throw new Error("Recherche vide");
	const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const rows = await callLogseq("logseq.DB.datascriptQuery", [SEARCH_QUERY, JSON.stringify(`(?i)${escaped}`)], signal);
	const matcher = new RegExp(escaped, "i");
	const trees: Record<string, block[]> = {};
	const lines: string[] = [];
	for (const row of rows ?? [])
	{
		if (lines.length >= MAX_RESULTS)
			break;
		const [uuid, title, page]: [string, string, string] = row;
		if (trees[page] === undefined)
			trees[page] = await getTree(page, signal);
		const ancestors = locate(trees[page], uuid, []) ?? [];
		const parts = title.split("\n");
		let line = parts[0];
		for (const part of parts)
		{
			if (matcher.test(part))
			{
				line = part;
				break;
			}
		}
		line = await resolveLinks(line, signal);
		lines.push(`${[page, ...ancestors].join(" > ")} : ${line}`);
	}
	if (lines.length === 0)
		return "Aucun résultat";
	return lines.join("\n");
}

function headings(blocks: block[], level: number, depth: number, lines: string[]): void
{
	if (level >= depth)
		return;
	for (const item of blocks)
	{
		if (item.heading === undefined)
			continue;
		lines.push(`${"  ".repeat(level)}- ${"#".repeat(item.heading)} ${item.title}`);
		headings(item.children, level + 1, depth, lines);
	}
}

export async function outline(page: string, depth: number, signal?: AbortSignal): Promise<string>
{
	const tree = await getPageTree(page, signal);
	const lines: string[] = [];
	headings(tree, 0, depth, lines);
	if (lines.length === 0)
		return "Aucun titre";
	return lines.join("\n");
}

export async function read(path: string, signal?: AbortSignal): Promise<string>
{
	const { page, segments } = parsePath(path);
	const tree = await getPageTree(page, signal);
	if (tree.length === 0)
		return "Page vide";
	if (segments.length === 0)
		return toMarkdown(tree);
	return toMarkdown([findBlock(tree, page, segments)]);
}
