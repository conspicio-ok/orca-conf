import { DELETED_PROPERTY, HEADING_PROPERTY, LANG_PROPERTY, ORDER_PROPERTY, callLogseq, getTree } from "./logseq";
import type { block } from "./logseq";
import { sameCode, toBatch, validateLine, validateNotions } from "./nomenclature";
import type { batchBlock, node, pendingBlock } from "./nomenclature";
import { findBlock, parsePath, requirePage, titled } from "./read";

const CODE_TAG =		"00000002-1454-9866-4100-000000000000";
const INSERT_OPTIONS =	{ sibling: false };
const AFTER_OPTIONS =	{ sibling: true };

interface indexTarget
{
	page:		string;
	heading:	string;
}

function collect(raw: any, out: any[]): void
{
	for (const item of raw ?? [])
	{
		out.push(item);
		collect(item.children, out);
	}
}

function findExisting(blocks: block[], item: node): block | null
{
	for (const current of blocks)
	{
		if (item.code !== undefined)
		{
			if (current.displayType === "code" && sameCode(current.title, item.code.content))
				return current;
			continue;
		}
		if (current.displayType === "code" || current.title !== item.title)
			continue;
		if (current.heading === item.heading)
			return current;
	}
	return null;
}

async function ensurePage(page: string, label: string, written: string[], signal?: AbortSignal): Promise<any>
{
	const entity = await callLogseq("logseq.Editor.getPage", [page], signal);
	const deleted = entity !== null && entity[`:${DELETED_PROPERTY}`] !== undefined;
	if (entity !== null && !deleted)
		return entity;
	const recycled = `la page « ${page} » est dans la corbeille de Logseq : demander à l'utilisateur (outil question) s'il restaure la page avec ou sans son contenu, puis appeler logseq_restore, puis relancer l'écriture`;
	let created: any;
	try
	{
		created = await callLogseq("logseq.Editor.createPage", [page, {}, { redirect: false }], signal);
	}
	catch (err)
	{
		if (deleted) throw new Error(recycled);
		throw err;
	}
	if (deleted && (created === null || created[`:${DELETED_PROPERTY}`] !== undefined)) throw new Error(recycled);
	written.push(`${label} « ${page} » créée`);
	return created;
}

async function insert(target: string, existing: block[], batch: batchBlock[], pending: pendingBlock[], label: string, written: string[], signal?: AbortSignal): Promise<void>
{
	const last = existing[existing.length - 1];
	const args = (last === undefined) ? [target, batch, INSERT_OPTIONS] : [last.uuid, batch, AFTER_OPTIONS];
	const created = await callLogseq("logseq.Editor.insertBatchBlock", args, signal);
	written.push(label);
	const flat: any[] = [];
	collect(created, flat);
	if (last !== undefined)
	{
		for (const item of flat)
			await callLogseq("logseq.Editor.removeBlockProperty", [item.uuid, ORDER_PROPERTY], signal);
	}
	for (const current of pending)
	{
		let uuid: string | null = null;
		for (let i = 0; i < flat.length; i++)
		{
			const item = flat[i];
			if (typeof item?.title === "string" && item.title === current.marker)
			{
				uuid = item.uuid;
				flat.splice(i, 1);
				break;
			}
		}
		if (uuid === null) throw new Error(`bloc introuvable après insertion : ${current.marker} (${label})`);
		if (current.lang !== undefined)
		{
			await callLogseq("logseq.Editor.addBlockTag", [uuid, CODE_TAG], signal);
			written.push(`tag Code posé sur le bloc code ${current.lang} (${label})`);
			await callLogseq("logseq.Editor.upsertBlockProperty", [uuid, LANG_PROPERTY, current.lang], signal);
			written.push(`langage ${current.lang} posé (${label})`);
		}
		if (current.numbered === true)
		{
			await callLogseq("logseq.Editor.upsertBlockProperty", [uuid, ORDER_PROPERTY, "number"], signal);
			written.push(`numérotation posée (${label})`);
		}
		await callLogseq("logseq.Editor.updateBlock", [uuid, current.content], signal);
		written.push(`contenu écrit (${label})`);
	}
}

async function merge(target: string, existing: block[], nodes: node[], path: string, written: string[], signal?: AbortSignal): Promise<void>
{
	const batch: batchBlock[] = [];
	const pending: pendingBlock[] = [];
	for (const item of nodes)
	{
		const found = findExisting(existing, item);
		if (found === null)
		{
			batch.push(toBatch(item, pending));
			continue;
		}
		if (item.heading !== undefined)
			await merge(found.uuid, found.children, item.children ?? [], `${path} > ${item.title}`, written, signal);
	}
	if (batch.length > 0)
		await insert(target, existing, batch, pending, `ajouts sous « ${path} »`, written, signal);
}

async function writeIndex(page: string, index: indexTarget, written: string[], signal?: AbortSignal): Promise<void>
{
	const link = `[[${page}]]`;
	await ensurePage(index.page, "page d'index", written, signal);
	const tree = await getTree(index.page, signal);
	const heading = titled(tree, index.heading)[0];
	if (heading === undefined)
	{
		const batch: batchBlock[] =
		[
			{
				content:	index.heading,
				properties:	{ [HEADING_PROPERTY]: 2 },
				children:	[{ content: link }],
			},
		];
		await insert(index.page, tree, batch, [], `index « ${index.page} > ${index.heading} » avec ${link}`, written, signal);
		return;
	}
	for (const item of heading.children)
	{
		if (item.title.toLowerCase() === link.toLowerCase())
			return;
	}
	await insert(heading.uuid, heading.children, [{ content: link }], [], `${link} sous « ${index.page} > ${index.heading} »`, written, signal);
}

export async function write(page: string, notions: node[], index: indexTarget | undefined, signal?: AbortSignal): Promise<string>
{
	const errors = validateNotions(notions);
	const pageError = validateLine(page);
	if (pageError !== null)
		errors.unshift(`page : nom ${pageError}`);
	if (index !== undefined)
	{
		const indexPageError = validateLine(index.page);
		if (indexPageError !== null)
			errors.push(`index : page ${indexPageError}`);
		const indexHeadingError = validateLine(index.heading);
		if (indexHeadingError !== null)
			errors.push(`index : titre ${indexHeadingError}`);
	}
	if (errors.length > 0) throw new Error(`Écriture refusée, rien n'a été écrit : ${errors.join(" ; ")}`);
	const written: string[] = [];
	try
	{
		await ensurePage(page, "page", written, signal);
		const tree = await getTree(page, signal);
		await merge(page, tree, notions, page, written, signal);
		if (index !== undefined)
			await writeIndex(page, index, written, signal);
	}
	catch (err)
	{
		const message = (err instanceof Error) ? err.message : "Erreur Inconnue";
		const done = (written.length === 0) ? "rien" : written.join(" ; ");
		throw new Error(`Écriture interrompue. Déjà écrit : ${done}. Raison : ${message}`);
	}
	if (written.length === 0)
		return "Rien à écrire : tout est déjà présent";
	return `Écrit : ${written.join(" ; ")}`;
}

export async function edit(path: string, text: string, signal?: AbortSignal): Promise<string>
{
	const { page, segments } = parsePath(path);
	if (segments.length === 0) throw new Error("Chemin incomplet : indiquer Page > ... > texte exact du bloc");
	const lineError = validateLine(text);
	if (lineError !== null) throw new Error(`Texte ${lineError}`);
	await requirePage(page, signal);
	const tree = await getTree(page, signal);
	const target = findBlock(tree, page, segments);
	await callLogseq("logseq.Editor.updateBlock", [target.uuid, text], signal);
	return `Modifié : ${path}`;
}

export async function remove(path: string, signal?: AbortSignal): Promise<string>
{
	const { page, segments } = parsePath(path);
	if (segments.length === 0)
	{
		await requirePage(page, signal);
		await callLogseq("logseq.Editor.deletePage", [page], signal);
		return `Page supprimée : ${page}`;
	}
	const tree = await getTree(page, signal);
	const target = findBlock(tree, page, segments);
	await callLogseq("logseq.Editor.removeBlock", [target.uuid], signal);
	return `Bloc supprimé : ${path}`;
}

export async function restore(page: string, content: "keep" | "empty", signal?: AbortSignal): Promise<string>
{
	const entity = await callLogseq("logseq.Editor.getPage", [page], signal);
	if (entity === null) throw new Error(`Page introuvable : « ${page} »`);
	if (entity[`:${DELETED_PROPERTY}`] === undefined) throw new Error(`Page « ${page} » absente de la corbeille`);
	await callLogseq("logseq.Editor.restorePage", [page], signal);
	if (content === "keep")
		return `Page « ${page} » restaurée avec son contenu`;
	const tree = await getTree(page, signal);
	for (const item of tree)
		await callLogseq("logseq.Editor.removeBlock", [item.uuid], signal);
	return `Page « ${page} » restaurée vide`;
}
