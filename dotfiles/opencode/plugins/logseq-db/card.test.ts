import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";

registerHooks(
{
	resolve(specifier, context, nextResolve)
	{
		if (specifier.startsWith(".") && extname(specifier) === "")
			return { ...nextResolve(`${specifier}.ts`, context), format: "module-typescript" };
		return nextResolve(specifier, context);
	},
});

const FAKE_URL =	"http://logseq.invalid";
const FAKE_API =	`${FAKE_URL}/api`;
const FAKE_TOKEN =	"faux-jeton-test";
const ORDER =		"logseq.property/order-list-type";
const CARD_CLASS =	"class-card";
const PATH =		"Test > Test cartes";

const fakeHome = await mkdtemp(join(tmpdir(), "card-test-"));
await mkdir(join(fakeHome, ".config/agents"), { recursive: true });
await writeFile(join(fakeHome, ".config/agents/LOGSEQ_API_KEY"), FAKE_TOKEN);
process.env.HOME = fakeHome;
process.env.LOGSEQ_URL = FAKE_URL;

interface rawBlock
{
	uuid:										string;
	title:										string;
	children:									rawBlock[];
	":logseq.property.node/display-type"?:		string;
}

interface call
{
	method:		string;
	args:		any[];
}

interface failure
{
	method:		string;
	nth:		number;
}

interface fakeState
{
	pages:			Map<string, any>;
	tree:			rawBlock[];
	cards:			Set<string>;
	calls:			call[];
	fail:			failure | null;
	insertNoop:		boolean;
	counts:			Map<string, number>;
	nextId:			number;
}

const state: fakeState =
{
	pages:			new Map(),
	tree:			[],
	cards:			new Set(),
	calls:			[],
	fail:			null,
	insertNoop:		false,
	counts:			new Map(),
	nextId:			0,
};

function locateRaw(list: rawBlock[], uuid: string): { list: rawBlock[]; index: number } | null
{
	for (let i = 0; i < list.length; i++)
	{
		if (list[i].uuid === uuid)
			return { list, index: i };
		const found = locateRaw(list[i].children, uuid);
		if (found !== null)
			return found;
	}
	return null;
}

function findRaw(uuid: string): rawBlock
{
	const found = locateRaw(state.tree, uuid);
	if (found === null) throw new Error(`Bloc introuvable dans le faux arbre : ${uuid}`);
	return found.list[found.index];
}

function callsOf(method: string): call[]
{
	const result: call[] = [];
	for (const item of state.calls)
	{
		if (item.method === method)
			result.push(item);
	}
	return result;
}

function seed(page: string, tree: rawBlock[], cardUuids: string[], deleted?: boolean): void
{
	state.pages.set(page, (deleted === true) ? { ":logseq.property/deleted-at": 1 } : { title: page });
	state.tree = tree;
	state.cards = new Set(cardUuids);
}

function newId(): string
{
	state.nextId++;
	return `new-${state.nextId}`;
}

function build(item: any, flat: any[]): rawBlock
{
	const raw: rawBlock = { uuid: newId(), title: item.content, children: [] };
	flat.push({ uuid: raw.uuid, title: raw.title });
	for (const child of item.children ?? [])
		raw.children.push(build(child, flat));
	return raw;
}

function insertBatch(target: string, batch: any[], options: { sibling: boolean }): any[]
{
	const flat: any[] = [];
	const built: rawBlock[] = [];
	for (const item of batch)
		built.push(build(item, flat));
	if (state.insertNoop)
		return flat;
	const found = locateRaw(state.tree, target);
	if (found === null) throw new Error(`Cible d'insertion introuvable : ${target}`);
	if (options.sibling)
	{
		found.list.splice(found.index + 1, 0, ...built);
		return flat;
	}
	for (const raw of built)
		found.list[found.index].children.push(raw);
	return flat;
}

function dispatch(method: string, args: any[]): any
{
	if (method === "logseq.Editor.getPage")
		return state.pages.get(args[0]) ?? null;
	if (method === "logseq.Editor.getPageBlocksTree")
		return structuredClone(state.tree);
	if (method === "logseq.DB.datascriptQuery")
	{
		if (!String(args[0]).includes("[?b :block/tags ?c]"))
			return [[CARD_CLASS]];
		const rows: string[][] = [];
		for (const uuid of state.cards)
			rows.push([uuid]);
		return rows;
	}
	if (method === "logseq.Editor.insertBatchBlock")
		return insertBatch(args[0], args[1], args[2]);
	if (method === "logseq.Editor.removeBlockProperty")
		return null;
	if (method === "logseq.Editor.addBlockTag")
	{
		if (args[1] === CARD_CLASS)
			state.cards.add(args[0]);
		return null;
	}
	if (method === "logseq.Editor.updateBlock")
	{
		findRaw(args[0]).title = args[1];
		return null;
	}
	if (method === "logseq.Editor.removeBlock")
	{
		const found = locateRaw(state.tree, args[0]);
		if (found === null) throw new Error(`Bloc à supprimer introuvable : ${args[0]}`);
		found.list.splice(found.index, 1);
		return null;
	}
	throw new Error(`Méthode inconnue du faux Logseq : ${method}`);
}

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response>
{
	if (String(input) !== FAKE_API) throw new Error(`Sortie réseau refusée : ${String(input)}`);
	const headers: any = init?.headers ?? {};
	if (headers.Authorization !== `Bearer ${FAKE_TOKEN}`) throw new Error("Jeton factice absent : appel refusé");
	const { method, args } = JSON.parse(String(init?.body));
	state.calls.push({ method, args });
	const count = (state.counts.get(method) ?? 0) + 1;
	state.counts.set(method, count);
	if (state.fail !== null && state.fail.method === method && state.fail.nth === count)
		return new Response(JSON.stringify({ error: "panne" }));
	const result = dispatch(method, args);
	if (result === null)
		return new Response("");
	return new Response(JSON.stringify(result));
}

assert.equal(process.env.HOME, fakeHome);
assert.equal(process.env.LOGSEQ_URL, FAKE_URL);

globalThis.fetch = fakeFetch;

const { createCard, readCards, editCard, deleteCard } = await import("./card");

function heading(children: rawBlock[]): rawBlock[]
{
	return [{ uuid: "head", title: "Test cartes", children }];
}

function card(uuid: string, front: string, backs: string[]): rawBlock
{
	const children: rawBlock[] = [];
	for (let i = 0; i < backs.length; i++)
		children.push({ uuid: `${uuid}-back-${i}`, title: backs[i], children: [] });
	return { uuid, title: front, children };
}

function tagged(): string[]
{
	const result: string[] = [];
	for (const item of callsOf("logseq.Editor.addBlockTag"))
	{
		assert.equal(item.args[1], CARD_CLASS);
		result.push(item.args[0]);
	}
	return result;
}

beforeEach(() =>
{
	state.pages = new Map();
	state.tree = [];
	state.cards = new Set();
	state.calls = [];
	state.fail = null;
	state.insertNoop = false;
	state.counts = new Map();
	state.nextId = 0;
});

test("create : carte simple sur titre vide", async () =>
{
	seed("Test", heading([]), []);
	const message = await createCard(PATH, "chat", "cat", false);
	assert.match(message, /Carte\(s\) créée\(s\)/);
	const head = findRaw("head");
	assert.equal(head.children.length, 1);
	const created = head.children[0];
	assert.equal(created.title, "chat");
	assert.equal(created.children.length, 1);
	assert.equal(created.children[0].title, "cat");
	assert.equal(state.cards.has(created.uuid), true);
	assert.deepEqual(tagged(), [created.uuid]);
	assert.equal(callsOf("logseq.Editor.removeBlockProperty").length, 0);
});

test("create : titre déjà garni retire ORDER sur la carte et son enfant", async () =>
{
	seed("Test", heading([{ uuid: "note", title: "note", children: [] }]), []);
	await createCard(PATH, "chat", "cat", false);
	const head = findRaw("head");
	assert.equal(head.children.length, 2);
	const created = head.children[1];
	assert.equal(created.title, "chat");
	const removed: any[][] = [];
	for (const item of callsOf("logseq.Editor.removeBlockProperty"))
		removed.push(item.args);
	assert.deepEqual(removed, [[created.uuid, ORDER], [created.children[0].uuid, ORDER]]);
	assert.deepEqual(tagged(), [created.uuid]);
});

test("create : both_ways crée deux cartes et ne tague que les cartes", async () =>
{
	seed("Test", heading([]), []);
	await createCard(PATH, "chat", "cat", true);
	const head = findRaw("head");
	assert.equal(head.children.length, 2);
	const first = head.children[0];
	const second = head.children[1];
	assert.equal(first.title, "chat");
	assert.equal(first.children[0].title, "cat");
	assert.equal(second.title, "cat");
	assert.equal(second.children[0].title, "chat");
	assert.deepEqual(tagged(), [first.uuid, second.uuid]);
	assert.equal(state.cards.has(first.children[0].uuid), false);
	assert.equal(state.cards.has(second.children[0].uuid), false);
});

test("create : répétition sans insertion", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"])]), ["c1"]);
	const message = await createCard(PATH, "chat", "cat", false);
	assert.equal(message, "Rien à écrire : carte déjà présente");
	assert.equal(callsOf("logseq.Editor.insertBatchBlock").length, 0);
});

test("create : même question autre réponse refusée", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"])]), ["c1"]);
	await assert.rejects(createCard(PATH, "chat", "dog", false), /autre réponse/);
	assert.equal(callsOf("logseq.Editor.insertBatchBlock").length, 0);
});

test("create : recto et verso identiques avec both_ways refusé", async () =>
{
	seed("Test", heading([]), []);
	await assert.rejects(createCard(PATH, "chat", "chat", true), /identiques/);
	assert.equal(state.calls.length, 0);
});

test("create : recto et verso identiques sans both_ways crée une carte", async () =>
{
	seed("Test", heading([]), []);
	await createCard(PATH, "chat", "chat", false);
	const head = findRaw("head");
	assert.equal(head.children.length, 1);
	assert.deepEqual(tagged(), [head.children[0].uuid]);
});

test("create : page en corbeille refusée", async () =>
{
	seed("Test", heading([]), [], true);
	await assert.rejects(createCard(PATH, "chat", "cat", false), /corbeille/);
	assert.equal(callsOf("logseq.Editor.insertBatchBlock").length, 0);
});

test("create : chemin sans titre refusé", async () =>
{
	seed("Test", heading([]), []);
	await assert.rejects(createCard("Test", "chat", "cat", false), /Chemin incomplet/);
	assert.equal(state.calls.length, 0);
});

test("create : chemin sur une carte refusé", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"])]), ["c1"]);
	await assert.rejects(createCard(`${PATH} > chat`, "chien", "dog", false), /est une carte/);
	assert.equal(callsOf("logseq.Editor.insertBatchBlock").length, 0);
});

test("create : chemin sur un bloc code refusé", async () =>
{
	seed("Test", heading([{ uuid: "code", title: "x", children: [], ":logseq.property.node/display-type": "code" }]), []);
	await assert.rejects(createCard(`${PATH} > x`, "chat", "cat", false), /bloc code/);
	assert.equal(callsOf("logseq.Editor.insertBatchBlock").length, 0);
});

test("create : insertion sans effet sur l'arbre déclarée incertaine", async () =>
{
	seed("Test", heading([]), []);
	state.insertNoop = true;
	await assert.rejects(createCard(PATH, "chat", "cat", false), /incertaine/);
	assert.equal(callsOf("logseq.Editor.insertBatchBlock").length, 1);
	assert.equal(callsOf("logseq.Editor.addBlockTag").length, 0);
});

test("create : échec de addBlockTag signalé", async () =>
{
	seed("Test", heading([]), []);
	state.fail = { method: "logseq.Editor.addBlockTag", nth: 1 };
	await assert.rejects(createCard(PATH, "chat", "cat", false), /sans tag Card.*logseq_remove/);
	assert.equal(callsOf("logseq.Editor.addBlockTag").length, 1);
});

test("read : clés front, back, reverse et réciprocité", async () =>
{
	const uuids = ["card-a", "card-b", "card-c", "note-x"];
	const children: rawBlock[] =
	[
		card(uuids[0], "chat", ["cat"]),
		card(uuids[1], "cat", ["chat"]),
		card(uuids[2], "dog", ["chien"]),
		{ uuid: uuids[3], title: "note", children: [] },
	];
	seed("Test", heading(children), [uuids[0], uuids[1], uuids[2]]);
	const text = await readCards(PATH);
	for (const uuid of uuids)
		assert.equal(text.includes(uuid), false);
	const result = JSON.parse(text);
	for (const entry of result)
		assert.deepEqual(Object.keys(entry).sort(), ["back", "front", "reverse"]);
	const expected =
	[
		{ front: "chat", back: "cat", reverse: true },
		{ front: "cat", back: "chat", reverse: true },
		{ front: "dog", back: "chien", reverse: false },
	];
	assert.deepEqual(result, expected);
});

test("read : titre sans carte", async () =>
{
	seed("Test", heading([{ uuid: "note", title: "note", children: [] }]), []);
	assert.equal(await readCards(PATH), "Aucune carte");
});

test("edit : un seul sens modifié", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"]), card("c2", "cat", ["chat"])]), ["c1", "c2"]);
	await editCard(PATH, "chat", "chien", "dog");
	const edited = findRaw("c1");
	assert.equal(edited.title, "chien");
	assert.equal(edited.children[0].title, "dog");
	assert.deepEqual(findRaw("c2"), card("c2", "cat", ["chat"]));
});

test("edit : carte sans réponse reçoit un enfant", async () =>
{
	seed("Test", heading([card("c1", "chat", [])]), ["c1"]);
	await editCard(PATH, "chat", "chat", "cat");
	const inserts = callsOf("logseq.Editor.insertBatchBlock");
	assert.equal(inserts.length, 1);
	assert.deepEqual(inserts[0].args, ["c1", [{ content: "cat" }], { sibling: false }]);
	assert.equal(findRaw("c1").children[0].title, "cat");
});

test("edit : réponse sur plusieurs blocs refusée", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat", "minou"])]), ["c1"]);
	await assert.rejects(editCard(PATH, "chat", "chat", "cat"), /plusieurs blocs/);
	assert.equal(callsOf("logseq.Editor.updateBlock").length, 0);
});

test("edit : échec à mi-chemin signalé", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"])]), ["c1"]);
	state.fail = { method: "logseq.Editor.updateBlock", nth: 2 };
	await assert.rejects(editCard(PATH, "chat", "chien", "dog"), /modifiée à moitié/);
	assert.equal(findRaw("c1").title, "chien");
	assert.equal(findRaw("c1").children[0].title, "cat");
});

test("delete : une seule carte supprimée", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"]), card("c2", "cat", ["chat"])]), ["c1", "c2"]);
	await deleteCard(PATH, "chat");
	const removed = callsOf("logseq.Editor.removeBlock");
	assert.equal(removed.length, 1);
	assert.deepEqual(removed[0].args, ["c1"]);
	assert.equal(findRaw("head").children.length, 1);
	assert.equal(findRaw("head").children[0].uuid, "c2");
});

test("delete : plusieurs candidats refusés", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"]), card("c2", "chat", ["minou"])]), ["c1", "c2"]);
	await assert.rejects(deleteCard(PATH, "chat"), /Plusieurs cartes/);
	assert.equal(callsOf("logseq.Editor.removeBlock").length, 0);
});

test("delete : question sans correspondance refusée", async () =>
{
	seed("Test", heading([card("c1", "chat", ["cat"])]), ["c1"]);
	await assert.rejects(deleteCard(PATH, "chien"), /Aucune carte.*Cartes disponibles/);
	assert.equal(callsOf("logseq.Editor.removeBlock").length, 0);
});
