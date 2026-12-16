import { strict as assert } from "node:assert";
import { isAbsolute } from "node:path";

export const NODE_STATUSES = ["todo", "running", "waiting", "alert", "done"] as const;

export type nodeStatus = typeof NODE_STATUSES[number];

export const PIPELINE_STATES = ["draft", "running", "stopped"] as const;

export type pipelineState = typeof PIPELINE_STATES[number];

export type exchange =
{
	attempt:	number;
	parent:		string;
	path:		string | null;
	reason:		string;
	accepted:	boolean | null;
	reply:		string;
};

export type node =
{
	id:			string;
	name:		string;
	agentType:	string;
	prompt:		string;
	files:		string[];
	deps:		string[];
	status:		nodeStatus;
	agentId:	string | null;
	error:		string | null;
	gate:		boolean;
	gateText:	string | null;
	gateRound:	number;
	handoff:	string | null;
	silent:		boolean;
	attempts:	number;
	retryable:	boolean;
	retryNote:	string | null;
	conclusion:	string | null;
	exchanges:	exchange[];
};

export type pipeline =
{
	id:			string;
	sessionID:	string;
	name:		string;
	state:		pipelineState;
	isDone:		boolean;
	ttl:		number | null;
	nodes:		node[];
};

export type nodeRef = { owner: pipeline; found: node };

type gateLink =
{
	nodeId:	string;
	gateId:	string;
};

const DONE_TTL = 3;

const pipelines = new Map<string, pipeline>();

const nodeSessions = new Map<string, { pipelineId: string; nodeId: string }>();

export function createPipeline(sessionID: string, name: string): pipeline
{
	if (name === "")
		throw new Error("Le nom de la pipeline ne peut pas être vide");
	const created: pipeline =
	{
		id:		crypto.randomUUID(),
		sessionID,
		name,
		state:	"draft",
		isDone:	false,
		ttl:	null,
		nodes:	[],
	};
	pipelines.set(created.id, created);
	assertPipelineInvariants(created);
	return created;
}

export function getPipeline(sessionID: string, id: string): pipeline
{
	const found = pipelines.get(id);
	if (found === undefined || found.sessionID !== sessionID)
		throw new Error(`Pipeline introuvable : ${id}`);
	return found;
}

export function listPipelines(): pipeline[]
{
	return Array.from(pipelines.values());
}

export function updatePipeline(sessionID: string, id: string, name: string): pipeline
{
	if (name === "")
		throw new Error("Le nom de la pipeline ne peut pas être vide");
	const found = getPipeline(sessionID, id);
	found.name = name;
	assertPipelineInvariants(found);
	return found;
}

export function deletePipeline(sessionID: string, id: string): void
{
	const found = getPipeline(sessionID, id);
	if (hasRunningNode(found))
		throw new Error("Pipeline en cours : utiliser /flow-stop avant suppression");
	pipelines.delete(id);
}

export function tickTurn(sessionID: string): boolean
{
	let changed = false;
	for (const found of pipelines.values())
	{
		if (found.sessionID !== sessionID)
			continue;
		if (found.nodes.length === 0 && found.state === "draft")
		{
			pipelines.delete(found.id);
			changed = true;
			continue;
		}
		if (!found.isDone || found.ttl === null)
			continue;
		found.ttl -= 1;
		changed = true;
		if (found.ttl <= 0)
			pipelines.delete(found.id);
	}
	for (const found of pipelines.values())
		assert(found.ttl === null || found.ttl > 0, "Pipeline conservée avec un ttl expiré");
	return changed;
}

function refreshDone(found: pipeline): void
{
	let done = found.nodes.length > 0;
	for (const item of found.nodes)
	{
		if (item.status !== "done")
			done = false;
	}
	if (done && !found.isDone)
	{
		found.ttl = DONE_TTL;
		assert(found.ttl === DONE_TTL, "ttl initial incorrect");
	}
	if (!done)
		found.ttl = null;
	found.isDone = done;
	let expected = found.nodes.length > 0;
	for (const item of found.nodes)
	{
		if (item.status !== "done")
			expected = false;
	}
	assert(found.isDone === expected, "isDone incohérent avec l'état des nœuds");
	assert(found.isDone || found.ttl === null, "ttl non nul sur une pipeline non terminée");
	assert(!found.isDone || (found.ttl !== null && found.ttl > 0), "ttl absent ou expiré sur une pipeline terminée");
	assert(found.ttl === null || found.ttl <= DONE_TTL, "ttl supérieur à la durée prévue");
}

function requireDraft(owner: pipeline): void
{
	if (owner.state !== "draft")
		throw new Error("Structure figée : la pipeline n'est plus en brouillon");
}

function findNode(sessionID: string, id: string): nodeRef
{
	for (const owner of pipelines.values())
	{
		if (owner.sessionID !== sessionID)
			continue;
		for (const found of owner.nodes)
		{
			if (found.id === id)
				return { owner, found };
		}
	}
	throw new Error(`Nœud introuvable : ${id}`);
}

export function resolveNodeRef(sessionID: string, key: string): nodeRef
{
	const named: nodeRef[] = [];
	for (const owner of pipelines.values())
	{
		if (owner.sessionID !== sessionID)
			continue;
		for (const found of owner.nodes)
		{
			if (found.id === key)
				return { owner, found };
			if (found.name === key)
				named.push({ owner, found });
		}
	}
	if (named.length > 1)
		throw new Error(`Nom de nœud ambigu : ${key}`);
	if (named.length === 1)
		return named[0];
	throw new Error(`Nœud introuvable : ${key}`);
}

export function resolveNode(sessionID: string, key: string): node
{
	return resolveNodeRef(sessionID, key).found;
}

function resolveDeps(owner: pipeline, deps: string[]): string[]
{
	const resolved: string[] = [];
	for (const dep of deps)
	{
		let byId = false;
		const named: string[] = [];
		for (const item of owner.nodes)
		{
			if (item.id === dep)
				byId = true;
			if (item.name === dep)
				named.push(item.id);
		}
		if (byId)
		{
			resolved.push(dep);
			continue;
		}
		if (named.length > 1)
			throw new Error(`Nom de nœud ambigu : ${dep}`);
		resolved.push((named.length === 1) ? named[0] : dep);
	}
	return resolved;
}

function hasAncestor(owner: pipeline, startIds: string[], targetId: string): boolean
{
	const visited = new Set<string>();
	const pending = Array.from(startIds);
	for (let i = 0; i < pending.length; i++)
	{
		const current = pending[i];
		if (current === targetId)
			return true;
		if (visited.has(current))
			continue;
		visited.add(current);
		for (const item of owner.nodes)
		{
			if (item.id !== current)
				continue;
			for (const dep of item.deps)
				pending.push(dep);
		}
	}
	return false;
}

function assertPipelineInvariants(owner: pipeline): void
{
	const ids = new Set<string>();
	for (const item of owner.nodes)
	{
		assert(!ids.has(item.id), "Identifiant de nœud en double");
		ids.add(item.id);
		assert(NODE_STATUSES.includes(item.status), "État de nœud inconnu");
		assert(item.error === null || item.status === "alert" || item.status === "waiting", "Erreur sur un nœud qui n'est pas en alerte");
		assert(item.gateText === null || (item.status === "waiting" && item.gate), "Texte de validation hors pause de validation");
		assert(item.retryable || item.status === "alert", "Nœud non relançable hors alerte");
		assert(item.status !== "running" || owner.state !== "draft", "Nœud en cours dans une pipeline en brouillon");
		assert(item.agentId === null || nodeSessions.get(item.agentId)?.nodeId === item.id, "Session de nœud absente du registre");
	}
	for (const item of owner.nodes)
	{
		const seen = new Set<string>();
		for (const dep of item.deps)
		{
			assert(dep !== item.id, "Nœud dépendant de lui-même");
			assert(!seen.has(dep), "Dépendance en double");
			assert(ids.has(dep), "Dépendance hors pipeline");
			seen.add(dep);
		}
		assert(!hasAncestor(owner, item.deps, item.id), "Cycle dans le graphe de la pipeline");
	}
}

function gateLinks(owner: pipeline): gateLink[]
{
	const links: gateLink[] = [];
	for (const item of owner.nodes)
	{
		for (const other of owner.nodes)
		{
			if (other.gate && hasAncestor(owner, item.deps, other.id))
				links.push({ nodeId: item.id, gateId: other.id });
		}
	}
	return links;
}

function assertGateLinksKept(owner: pipeline, links: gateLink[]): void
{
	for (const link of links)
	{
		for (const item of owner.nodes)
		{
			if (item.id === link.nodeId)
				assert(hasAncestor(owner, item.deps, link.gateId), "Nœud détaché d'un arrêt de validation ancêtre");
		}
	}
}

function validateDeps(owner: pipeline, nodeId: string | null, deps: string[]): void
{
	const seen = new Set<string>();
	for (const dep of deps)
	{
		if (dep === nodeId)
			throw new Error("Un nœud ne peut pas dépendre de lui-même");
		if (seen.has(dep))
			throw new Error(`Parent en double : ${dep}`);
		seen.add(dep);
		let inside = false;
		for (const item of owner.nodes)
		{
			if (item.id === dep)
				inside = true;
		}
		if (!inside)
			throw new Error(`Parent hors pipeline : ${dep}`);
	}
	if (nodeId !== null && hasAncestor(owner, deps, nodeId))
		throw new Error("Dépendance circulaire refusée");
}

export function createNode(sessionID: string, pipelineId: string, name: string, agentType: string, prompt: string, files: string[], deps: string[], gate: boolean, silent: boolean): node
{
	if (name === "")
		throw new Error("Le nom du nœud ne peut pas être vide");
	if (agentType === "")
		throw new Error("Le type d'agent ne peut pas être vide");
	if (prompt === "")
		throw new Error("Le prompt du nœud ne peut pas être vide");
	const owner = getPipeline(sessionID, pipelineId);
	requireDraft(owner);
	const resolved = resolveDeps(owner, deps);
	validateDeps(owner, null, resolved);
	const created: node =
	{
		id:			crypto.randomUUID(),
		name,
		agentType,
		prompt,
		files:		Array.from(new Set(files)),
		deps:		resolved,
		status:		"todo",
		agentId:	null,
		error:		null,
		gate,
		gateText:	null,
		gateRound:	0,
		handoff:	null,
		silent,
		attempts:	0,
		retryable:	true,
		retryNote:	null,
		conclusion:	null,
		exchanges:	[],
	};
	owner.nodes.push(created);
	refreshDone(owner);
	assertPipelineInvariants(owner);
	return created;
}

export function getNode(sessionID: string, id: string): node
{
	return findNode(sessionID, id).found;
}

export function listNodes(sessionID: string, pipelineId: string): node[]
{
	return getPipeline(sessionID, pipelineId).nodes;
}

export function updateNode(sessionID: string, id: string, changes: { name?: string; agentType?: string; prompt?: string; files?: string[]; deps?: string[]; status?: nodeStatus; gate?: boolean; silent?: boolean }): node
{
	if (changes.name !== undefined && changes.name === "")
		throw new Error("Le nom du nœud ne peut pas être vide");
	if (changes.agentType !== undefined && changes.agentType === "")
		throw new Error("Le type d'agent ne peut pas être vide");
	if (changes.prompt !== undefined && changes.prompt === "")
		throw new Error("Le prompt du nœud ne peut pas être vide");
	if (changes.status !== undefined && !NODE_STATUSES.includes(changes.status))
		throw new Error(`État inconnu : ${changes.status}`);
	const { owner, found } = findNode(sessionID, id);
	requireDraft(owner);
	if (found.status === "running" || found.status === "done")
		throw new Error("Nœud en cours ou terminé : modification refusée");
	if (changes.status !== undefined && changes.status !== "todo")
		throw new Error("Seul l'état todo est modifiable avant le lancement");
	const deps = (changes.deps !== undefined) ? resolveDeps(owner, changes.deps) : undefined;
	if (deps !== undefined)
	{
		validateDeps(owner, id, deps);
		for (const item of owner.nodes)
		{
			if (item.gate && hasAncestor(owner, found.deps, item.id) && !hasAncestor(owner, deps, item.id))
				throw new Error(`Le nœud doit rester descendant de l'arrêt de validation : ${item.id}`);
		}
	}
	const linksBefore = gateLinks(owner);
	if (changes.name !== undefined)
		found.name = changes.name;
	if (changes.agentType !== undefined)
		found.agentType = changes.agentType;
	if (changes.prompt !== undefined)
		found.prompt = changes.prompt;
	if (changes.files !== undefined)
		found.files = Array.from(new Set(changes.files));
	if (deps !== undefined)
		found.deps = deps;
	if (changes.status !== undefined)
		found.status = changes.status;
	if (changes.gate === true)
		found.gate = true;
	if (changes.silent !== undefined)
		found.silent = changes.silent;
	assertGateLinksKept(owner, linksBefore);
	refreshDone(owner);
	assertPipelineInvariants(owner);
	return found;
}

export function deleteNode(sessionID: string, id: string): void
{
	const { owner, found } = findNode(sessionID, id);
	requireDraft(owner);
	if (found.status === "running" || found.status === "done")
		throw new Error("Nœud en cours ou terminé : modification refusée");
	if (found.gate)
		throw new Error("Un arrêt de validation ne peut pas être supprimé");
	let hasChild = false;
	let underGate = false;
	for (const item of owner.nodes)
	{
		if (item.deps.includes(id))
			hasChild = true;
		if (item.gate && hasAncestor(owner, found.deps, item.id))
			underGate = true;
	}
	if (hasChild && underGate)
		throw new Error("Suppression refusée : les descendants seraient détachés de l'arrêt de validation");
	const linksBefore = gateLinks(owner);
	owner.nodes.splice(owner.nodes.indexOf(found), 1);
	for (const item of owner.nodes)
	{
		const index = item.deps.indexOf(id);
		if (index !== -1)
			item.deps.splice(index, 1);
	}
	for (const item of owner.nodes)
		assert(!item.deps.includes(id), "Dépendance vers un nœud supprimé");
	assertGateLinksKept(owner, linksBefore);
	refreshDone(owner);
	assertPipelineInvariants(owner);
}

export function hasRunningNode(owner: pipeline): boolean
{
	for (const item of owner.nodes)
	{
		if (item.status === "running" || item.status === "waiting")
			return true;
	}
	return false;
}

export function isNodeSession(sessionID: string): boolean
{
	return nodeSessions.has(sessionID);
}

export function nodeOfSession(sessionID: string): nodeRef | null
{
	const entry = nodeSessions.get(sessionID);
	if (entry === undefined)
		return null;
	const owner = pipelines.get(entry.pipelineId);
	if (owner === undefined)
		return null;
	for (const found of owner.nodes)
	{
		if (found.id === entry.nodeId)
			return { owner, found };
	}
	assert.fail("Nœud de session absent de sa pipeline");
}

export function startPipeline(sessionID: string, id: string): pipeline
{
	const found = getPipeline(sessionID, id);
	if (found.state !== "draft")
		throw new Error("La pipeline a déjà été lancée");
	if (found.nodes.length === 0)
		throw new Error("Pipeline sans nœud : lancement impossible");
	for (const item of found.nodes)
	{
		if (item.status !== "todo")
			throw new Error(`Nœud qui n'est pas à faire : ${item.name}`);
	}
	found.state = "running";
	assertPipelineInvariants(found);
	return found;
}

export function readyNodes(owner: pipeline): node[]
{
	const ready: node[] = [];
	if (owner.state !== "running")
		return ready;
	const statuses = new Map<string, nodeStatus>();
	for (const item of owner.nodes)
		statuses.set(item.id, item.status);
	for (const item of owner.nodes)
	{
		if (item.status !== "todo")
			continue;
		let parentsDone = true;
		for (const dep of item.deps)
		{
			if (statuses.get(dep) !== "done")
				parentsDone = false;
		}
		if (parentsDone)
			ready.push(item);
	}
	return ready;
}

export function markLaunching(ref: nodeRef): void
{
	assert(ref.found.status === "todo", "Lancement d'un nœud qui n'est pas à faire");
	assert(ref.owner.state === "running", "Lancement dans une pipeline qui n'est pas en cours");
	ref.found.status = "running";
	ref.found.agentId = null;
	ref.found.error = null;
	ref.found.attempts += 1;
	ref.found.conclusion = null;
	assertPipelineInvariants(ref.owner);
}

export function registerNodeSession(ref: nodeRef, sessionID: string): void
{
	assert(!nodeSessions.has(sessionID), "Session de nœud déjà inscrite");
	nodeSessions.set(sessionID, { pipelineId: ref.owner.id, nodeId: ref.found.id });
}

export function attachSession(ref: nodeRef, sessionID: string): void
{
	assert(ref.found.status === "running" && ref.found.agentId === null, "Session rattachée à un nœud qui n'est pas en lancement");
	ref.found.agentId = sessionID;
	assertPipelineInvariants(ref.owner);
}

export function finishNode(ref: nodeRef, status: "done" | "alert", error: string | null, retryable: boolean): void
{
	assert(ref.found.status === "running", "Fin d'un nœud qui n'est pas en cours");
	assert((status === "alert") === (error !== null), "Erreur incohérente avec l'état final");
	ref.found.status = status;
	ref.found.error = error;
	ref.found.retryable = (status === "done") ? true : retryable;
	refreshDone(ref.owner);
	assertPipelineInvariants(ref.owner);
}

export function pauseNode(ref: nodeRef, reason: string): void
{
	assert(ref.found.status === "running", "Pause d'un nœud qui n'est pas en cours");
	ref.found.status = "waiting";
	ref.found.error = reason;
	assertPipelineInvariants(ref.owner);
}

export function holdNode(ref: nodeRef, text: string, handoff: string): void
{
	assert(ref.found.status === "running" && ref.found.gate, "Validation d'un nœud qui n'est pas un arrêt de validation en cours");
	ref.found.status = "waiting";
	ref.found.error = "Validation attendue";
	ref.found.gateText = text;
	ref.found.handoff = handoff;
	ref.found.gateRound += 1;
	assertPipelineInvariants(ref.owner);
}

export function resumeNode(ref: nodeRef): void
{
	assert(ref.found.status === "waiting", "Reprise d'un nœud qui n'est pas en pause");
	ref.found.status = "running";
	ref.found.error = null;
	ref.found.gateText = null;
	assertPipelineInvariants(ref.owner);
}

export function retryNode(ref: nodeRef, note: string): void
{
	if (ref.owner.state !== "running")
		throw new Error("Pipeline arrêtée ou non lancée : relance impossible");
	if (ref.found.status !== "alert")
		throw new Error("Seul un nœud en échec peut être relancé");
	if (!ref.found.retryable)
		throw new Error("Nœud non relançable : interruption par l'utilisateur ou permission refusée");
	ref.found.status = "todo";
	ref.found.error = null;
	ref.found.retryNote = note;
	refreshDone(ref.owner);
	assertPipelineInvariants(ref.owner);
}

export function setConclusion(ref: nodeRef, text: string): void
{
	ref.found.conclusion = text;
}

export function addExchange(ref: nodeRef, parent: string, path: string | null, reason: string): exchange
{
	assert(ref.found.status === "running", "Échange d'un nœud qui n'est pas en cours");
	assert(reason.trim() !== "", "Échange sans justification");
	const created: exchange =
	{
		attempt:	ref.found.attempts,
		parent,
		path,
		reason,
		accepted:	null,
		reply:		"",
	};
	ref.found.exchanges.push(created);
	return created;
}

export function addFile(ref: nodeRef, path: string): void
{
	assert(path !== "" && isAbsolute(path), "Fichier modifiable sans chemin absolu");
	if (!ref.found.files.includes(path))
		ref.found.files.push(path);
	assert(ref.found.files.includes(path), "Fichier absent de la liste après ajout");
}

export function blockedDescendants(owner: pipeline, nodeId: string): node[]
{
	const blocked: node[] = [];
	for (const item of owner.nodes)
	{
		if (item.status === "todo" && hasAncestor(owner, item.deps, nodeId))
			blocked.push(item);
	}
	return blocked;
}

export function stopPipelines(sessionID: string): { agentIds: string[]; stopped: number }
{
	const agentIds: string[] = [];
	let stopped = 0;
	for (const owner of pipelines.values())
	{
		if (owner.sessionID !== sessionID || owner.state !== "running")
			continue;
		owner.state = "stopped";
		for (const item of owner.nodes)
		{
			if (item.status !== "running" && item.status !== "waiting")
				continue;
			item.status = "alert";
			item.error = "arrêté";
			item.gateText = null;
			stopped += 1;
			if (item.agentId !== null)
				agentIds.push(item.agentId);
		}
		for (const item of owner.nodes)
			assert(item.status !== "running" && item.status !== "waiting", "Nœud encore en cours après l'arrêt");
		assertPipelineInvariants(owner);
	}
	assert(agentIds.length <= stopped, "Plus de sessions arrêtées que de nœuds arrêtés");
	return { agentIds, stopped };
}

