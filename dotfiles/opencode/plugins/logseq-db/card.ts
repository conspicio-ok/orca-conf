import { DELETED_PROPERTY, ORDER_PROPERTY, callLogseq, getTree } from "./logseq";
import type { block } from "./logseq";
import { validateLine } from "./nomenclature";
import { findBlock, parsePath, titled } from "./read";

const CARD_CLASS_QUERY =	"[:find ?u :where [?c :db/ident :logseq.class/Card] [?c :block/uuid ?u]]";
const CARDS_QUERY =			"[:find ?u :where [?c :db/ident :logseq.class/Card] [?b :block/tags ?c] [?b :block/uuid ?u]]";

interface location
{
	parent:		block;
	cards:		block[];
}

interface cardBatch
{
	content:	string;
	children:	{ content: string }[];
}

let tail: Promise<void> = Promise.resolve();

export async function enqueue<T>(task: () => Promise<T>): Promise<T>
{
	const previous = tail;
	let release: () => void = () => {};
	tail = new Promise<void>((resolve) =>
	{
		release = resolve;
	});
	await previous;
	try
	{
		return await task();
	}
	finally
	{
		release();
	}
}

async function requireLivePage(page: string, signal?: AbortSignal): Promise<void>
{
	const entity = await callLogseq("logseq.Editor.getPage", [page], signal);
	if (entity === null) throw new Error(`Page introuvable : « ${page} »`);
	if (entity[`:${DELETED_PROPERTY}`] !== undefined) throw new Error(`La page « ${page} » est dans la corbeille de Logseq`);
}

async function cardIds(signal?: AbortSignal): Promise<Set<string>>
{
	const rows = await callLogseq("logseq.DB.datascriptQuery", [CARDS_QUERY], signal);
	const ids = new Set<string>();
	for (const row of rows ?? [])
		ids.add(row[0]);
	return ids;
}

async function cardClass(signal?: AbortSignal): Promise<string>
{
	const rows = await callLogseq("logseq.DB.datascriptQuery", [CARD_CLASS_QUERY], signal);
	const uuid = rows?.[0]?.[0];
	if (uuid === undefined) throw new Error("Classe Card introuvable dans le graphe Logseq");
	return uuid;
}

async function locate(path: string, signal?: AbortSignal): Promise<location>
{
	const { page, segments } = parsePath(path);
	if (segments.length === 0) throw new Error("Chemin incomplet : indiquer Page > ... > titre qui porte les cartes");
	await requireLivePage(page, signal);
	const parent = findBlock(await getTree(page, signal), page, segments);
	const ids = await cardIds(signal);
	if (ids.has(parent.uuid)) throw new Error(`Chemin « ${path} » : le dernier titre est une carte ; indiquer le titre qui porte les cartes`);
	if (parent.displayType === "code") throw new Error(`Chemin « ${path} » : le dernier élément est un bloc code ; indiquer le titre qui porte les cartes`);
	const cards: block[] = [];
	for (const item of parent.children)
	{
		if (ids.has(item.uuid))
			cards.push(item);
	}
	return (
	{
		parent,
		cards,
	});
}

function answerOf(item: block): string
{
	const titles: string[] = [];
	for (const child of item.children)
		titles.push(child.title);
	return titles.join("\n");
}

function hasReverse(item: block, cards: block[]): boolean
{
	const answer = answerOf(item);
	for (const other of cards)
	{
		if (other === item)
			continue;
		if (other.title === answer && answerOf(other) === item.title)
			return true;
	}
	return false;
}

function format(front: string, back: string): string
{
	return `« ${front} » → « ${back} »`;
}

function describe(item: block): string
{
	return format(item.title, answerOf(item));
}

function pickCard(cards: block[], question: string, path: string): block
{
	const matches = titled(cards, question);
	if (matches.length === 0)
	{
		const available: string[] = [];
		for (const item of cards)
			available.push(describe(item));
		const list = (available.length === 0) ? "aucune" : available.join(" ; ");
		throw new Error(`Aucune carte « ${question} » sous « ${path} ». Cartes disponibles : ${list}`);
	}
	if (matches.length > 1)
	{
		const found: string[] = [];
		for (const item of matches)
			found.push(describe(item));
		throw new Error(`Plusieurs cartes « ${question} » sous « ${path} » : ${found.join(" ; ")} ; demander à l'utilisateur de lever l'ambiguïté dans Logseq`);
	}
	return matches[0];
}

function validateCard(front: string, back: string): void
{
	const frontError = validateLine(front);
	if (frontError !== null) throw new Error(`Carte refusée : recto ${frontError}`);
	const backError = validateLine(back);
	if (backError !== null) throw new Error(`Carte refusée : verso ${backError}`);
}

function pending(cards: block[], front: string, back: string, path: string): boolean
{
	for (const item of cards)
	{
		if (item.title !== front)
			continue;
		if (answerOf(item) === back)
			return false;
		throw new Error(`Carte « ${front} » déjà présente sous « ${path} » avec une autre réponse : utiliser logseq_edit_card`);
	}
	return true;
}

async function insertedCards(path: string, before: number, batch: cardBatch[], signal?: AbortSignal): Promise<block[] | null>
{
	const { page, segments } = parsePath(path);
	const parent = findBlock(await getTree(page, signal), page, segments);
	const added = parent.children.slice(before);
	if (added.length !== batch.length)
		return null;
	for (let i = 0; i < added.length; i++)
	{
		if (added[i].title !== batch[i].content)
			return null;
	}
	return added;
}

export async function createCard(path: string, front: string, back: string, bothWays: boolean, signal?: AbortSignal): Promise<string>
{
	validateCard(front, back);
	if (bothWays && front === back) throw new Error("Carte refusée : recto et verso identiques, carte inverse impossible");
	const { parent, cards } = await locate(path, signal);
	const classUuid = await cardClass(signal);
	const batch: cardBatch[] = [];
	const described: string[] = [];
	const fronts: string[] = [];
	if (pending(cards, front, back, path))
	{
		batch.push({ content: front, children: [{ content: back }] });
		described.push(format(front, back));
		fronts.push(`« ${front} »`);
	}
	if (bothWays && pending(cards, back, front, path))
	{
		batch.push({ content: back, children: [{ content: front }] });
		described.push(format(back, front));
		fronts.push(`« ${back} »`);
	}
	if (batch.length === 0)
		return "Rien à écrire : carte déjà présente";
	const last = parent.children[parent.children.length - 1];
	const target = (last === undefined) ? parent.uuid : last.uuid;
	const before = parent.children.length;
	await callLogseq("logseq.Editor.insertBatchBlock", [target, batch, { sibling: last !== undefined }], signal);
	let created: block[] | null = null;
	try
	{
		created = await insertedCards(path, before, batch, signal);
	}
	catch
	{
	}
	if (created === null) throw new Error(`Insertion des cartes sous « ${path} » incertaine : aucun tag Card posé ; vérifier la page dans Logseq avant de relancer`);
	try
	{
		for (const item of created)
		{
			if (last !== undefined)
			{
				await callLogseq("logseq.Editor.removeBlockProperty", [item.uuid, ORDER_PROPERTY], signal);
				for (const child of item.children)
					await callLogseq("logseq.Editor.removeBlockProperty", [child.uuid, ORDER_PROPERTY], signal);
			}
			await callLogseq("logseq.Editor.addBlockTag", [item.uuid, classUuid], signal);
		}
	}
	catch (err)
	{
		const message = (err instanceof Error) ? err.message : "Erreur Inconnue";
		throw new Error(`Carte insérée sans tag Card sous « ${path} » : supprimer ${fronts.join(" et ")} avec logseq_remove puis relancer. Raison : ${message}`);
	}
	return `Carte(s) créée(s) sous « ${path} » : ${described.join(" ; ")}`;
}

export async function readCards(path: string, signal?: AbortSignal): Promise<string>
{
	const { cards } = await locate(path, signal);
	if (cards.length === 0)
		return "Aucune carte";
	const result: { front: string; back: string; reverse: boolean }[] = [];
	for (const item of cards)
		result.push({ front: item.title, back: answerOf(item), reverse: hasReverse(item, cards) });
	return JSON.stringify(result);
}

export async function editCard(path: string, question: string, front: string, back: string, signal?: AbortSignal): Promise<string>
{
	validateCard(front, back);
	const { cards } = await locate(path, signal);
	const target = pickCard(cards, question, path);
	if (target.children.length > 1) throw new Error(`Réponse de « ${question} » sur plusieurs blocs : la modifier avec logseq_edit`);
	await callLogseq("logseq.Editor.updateBlock", [target.uuid, front], signal);
	try
	{
		if (target.children.length === 1)
			await callLogseq("logseq.Editor.updateBlock", [target.children[0].uuid, back], signal);
		else
			await callLogseq("logseq.Editor.insertBatchBlock", [target.uuid, [{ content: back }], { sibling: false }], signal);
	}
	catch (err)
	{
		const message = (err instanceof Error) ? err.message : "Erreur Inconnue";
		throw new Error(`Carte modifiée à moitié sous « ${path} » : le recto est « ${front} » mais la réponse est restée « ${answerOf(target)} » ; relancer avec logseq_edit_card en désignant la carte par « ${front} ». Raison : ${message}`);
	}
	return `Carte modifiée sous « ${path} » : « ${front} » → « ${back} »`;
}

export async function deleteCard(path: string, question: string, signal?: AbortSignal): Promise<string>
{
	const { cards } = await locate(path, signal);
	const target = pickCard(cards, question, path);
	await callLogseq("logseq.Editor.removeBlock", [target.uuid], signal);
	return `Carte supprimée sous « ${path} » : « ${question} »`;
}
