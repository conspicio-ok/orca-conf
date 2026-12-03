import { randomUUID } from "node:crypto";

import { ORDER_PROPERTY, callLogseq, getTree } from "./logseq";
import type { block } from "./logseq";
import { findBlock, parsePath, requirePage } from "./read";

interface location
{
	parent:		block;
	tables:		block[];
}

function isTable(item: block): boolean
{
	return item.displayType !== "code" && item.title.startsWith("|");
}

function toTable(rows: string[][]): string
{
	if (rows.length < 2) throw new Error("Tableau refusé : au moins une ligne d'en-tête et une ligne de données");
	const width = rows[0].length;
	if (width < 2) throw new Error("Tableau refusé : au moins deux colonnes");
	const lines: string[] = [`|${" --- |".repeat(width)}`];
	for (let i = 0; i < rows.length; i++)
	{
		if (rows[i].length !== width) throw new Error(`Tableau refusé : la ligne ${i + 1} n'a pas ${width} cellules`);
		for (const cell of rows[i])
		{
			if (/[|\r\n]/.test(cell)) throw new Error(`Tableau refusé : « | » ou saut de ligne dans la ligne ${i + 1}`);
		}
		lines.push(`| ${rows[i].join(" | ")} |`);
	}
	return lines.join("\n");
}

function toRows(text: string): string[][]
{
	const rows: string[][] = [];
	for (const line of text.split("\n"))
	{
		const trimmed = line.trim();
		if (trimmed === "" || /^[|\s:-]+$/.test(trimmed))
			continue;
		const cells: string[] = [];
		for (const cell of trimmed.replace(/^\||\|$/g, "").split("|"))
			cells.push(cell.trim());
		rows.push(cells);
	}
	return rows;
}

async function locate(path: string, signal?: AbortSignal): Promise<location>
{
	const { page, segments } = parsePath(path);
	if (segments.length === 0) throw new Error("Chemin incomplet : indiquer Page > ... > titre qui porte le tableau");
	await requirePage(page, signal);
	const parent = findBlock(await getTree(page, signal), page, segments);
	const tables: block[] = [];
	for (const item of parent.children)
	{
		if (isTable(item))
			tables.push(item);
	}
	return (
	{
		parent,
		tables,
	});
}

function pickTable(tables: block[], index: number, path: string): block
{
	if (index < 1 || index > tables.length) throw new Error(`Tableau ${index} absent sous « ${path} » (${tables.length} tableau(x))`);
	return tables[index - 1];
}

export async function createTable(path: string, rows: string[][], signal?: AbortSignal): Promise<string>
{
	const content = toTable(rows);
	const { parent, tables } = await locate(path, signal);
	for (const item of tables)
	{
		if (item.title === content)
			return "Rien à écrire : tableau déjà présent";
	}
	const marker = `TABLE-${randomUUID()}`;
	const last = parent.children[parent.children.length - 1];
	const target = (last === undefined) ? parent.uuid : last.uuid;
	const created = await callLogseq("logseq.Editor.insertBatchBlock", [target, [{ content: marker }], { sibling: last !== undefined }], signal);
	const uuid = created?.[0]?.uuid;
	if (uuid === undefined) throw new Error(`Tableau introuvable après insertion : supprimer le bloc « ${marker} »`);
	await callLogseq("logseq.Editor.removeBlockProperty", [uuid, ORDER_PROPERTY], signal);
	await callLogseq("logseq.Editor.updateBlock", [uuid, content], signal);
	return `Tableau ${tables.length + 1} créé sous « ${path} »`;
}

export async function readTable(path: string, signal?: AbortSignal): Promise<string>
{
	const { tables } = await locate(path, signal);
	if (tables.length === 0)
		return "Aucun tableau";
	const result: { index: number; rows: string[][] }[] = [];
	for (let i = 0; i < tables.length; i++)
		result.push({ index: i + 1, rows: toRows(tables[i].title) });
	return JSON.stringify(result);
}

export async function editTable(path: string, index: number, rows: string[][], signal?: AbortSignal): Promise<string>
{
	const content = toTable(rows);
	const { tables } = await locate(path, signal);
	const target = pickTable(tables, index, path);
	await callLogseq("logseq.Editor.updateBlock", [target.uuid, content], signal);
	return `Tableau ${index} modifié sous « ${path} »`;
}

export async function deleteTable(path: string, index: number, signal?: AbortSignal): Promise<string>
{
	const { tables } = await locate(path, signal);
	const target = pickTable(tables, index, path);
	await callLogseq("logseq.Editor.removeBlock", [target.uuid], signal);
	return `Tableau ${index} supprimé sous « ${path} »`;
}
