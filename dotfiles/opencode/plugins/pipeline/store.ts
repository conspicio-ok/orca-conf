import { strict as assert } from "node:assert";

export const NODE_STATUSES = ["todo", "running", "waiting", "alert", "done"] as const;

export type nodeStatus = typeof NODE_STATUSES[number];

export type node =
{
	id:			string;
	name:		string;
	agentType:	string;
	files:		string[];
	deps:		string[];
	status:		nodeStatus;
	agentId:	string | null;
	gate:		boolean;
};

export type pipeline =
{
	id:			string;
	sessionID:	string;
	name:		string;
	isDone:		boolean;
	ttl:		number | null;
	nodes:		node[];
};

type gateLink =
{
	nodeId:	string;
	gateId:	string;
};

const DONE_TTL = 3;

const pipelines = new Map<string, pipeline>();

export function createPipeline(sessionID: string, name: string): pipeline
{
	if (name === "")
		throw new Error("Le nom de la pipeline ne peut pas être vide");
	const created: pipeline =
	{
		id:		crypto.randomUUID(),
		sessionID,
		name,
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
	getPipeline(sessionID, id);
	pipelines.delete(id);
}

export function tickTurn(sessionID: string): boolean
{
	let changed = false;
	for (const found of pipelines.values())
	{
		if (found.sessionID !== sessionID || !found.isDone || found.ttl === null)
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

function findNode(sessionID: string, id: string): { owner: pipeline; found: node }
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

export function createNode(sessionID: string, pipelineId: string, name: string, agentType: string, files: string[], deps: string[], gate: boolean): node
{
	if (name === "")
		throw new Error("Le nom du nœud ne peut pas être vide");
	if (agentType === "")
		throw new Error("Le type d'agent ne peut pas être vide");
	const owner = getPipeline(sessionID, pipelineId);
	validateDeps(owner, null, deps);
	const created: node =
	{
		id:			crypto.randomUUID(),
		name,
		agentType,
		files:		Array.from(new Set(files)),
		deps,
		status:		"todo",
		agentId:	null,
		gate,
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

export function updateNode(sessionID: string, id: string, changes: { name?: string; agentType?: string; files?: string[]; deps?: string[]; status?: nodeStatus; gate?: boolean }): node
{
	if (changes.name !== undefined && changes.name === "")
		throw new Error("Le nom du nœud ne peut pas être vide");
	if (changes.agentType !== undefined && changes.agentType === "")
		throw new Error("Le type d'agent ne peut pas être vide");
	if (changes.status !== undefined && !NODE_STATUSES.includes(changes.status))
		throw new Error(`État inconnu : ${changes.status}`);
	const { owner, found } = findNode(sessionID, id);
	if (changes.deps !== undefined)
	{
		validateDeps(owner, id, changes.deps);
		for (const item of owner.nodes)
		{
			if (item.gate && hasAncestor(owner, found.deps, item.id) && !hasAncestor(owner, changes.deps, item.id))
				throw new Error(`Le nœud doit rester descendant de l'arrêt de validation : ${item.id}`);
		}
	}
	const linksBefore = gateLinks(owner);
	if (changes.name !== undefined)
		found.name = changes.name;
	if (changes.agentType !== undefined)
		found.agentType = changes.agentType;
	if (changes.files !== undefined)
		found.files = Array.from(new Set(changes.files));
	if (changes.deps !== undefined)
		found.deps = changes.deps;
	if (changes.status !== undefined)
		found.status = changes.status;
	if (changes.gate === true)
		found.gate = true;
	assertGateLinksKept(owner, linksBefore);
	refreshDone(owner);
	assertPipelineInvariants(owner);
	return found;
}

export function deleteNode(sessionID: string, id: string): void
{
	const { owner, found } = findNode(sessionID, id);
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

