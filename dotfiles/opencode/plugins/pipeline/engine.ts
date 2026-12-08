import { strict as assert } from "node:assert";
import { DECISIONS } from "./rpc";
import type { pendingPermission } from "./rpc";
import { attachSession, finishNode, getPipeline, isNodeSession, listPipelines, markLaunching, nodeOfSession, readyNodes, registerNodeSession, startPipeline, stopPipelines } from "./store";
import type { nodeRef, pipeline } from "./store";

const START_TIMEOUT_MS =				120000;
const MAX_PARENT_DEPTH =				4;
const LIST_PAGE_SIZE =					100;
const MAX_LIST_PAGES =					20;
const MAX_DESCENDANTS =					200;
const WAKE_TIMEOUT_MS =					120000;
const MAX_PARENT_CACHE =				1000;
const MAX_TOOL_NAMES =					1000;
const FAILED_LOOKUP_TTL_MS =			5000;
const MAX_STOPPED_SESSIONS =			1000;
const MAX_STOP_RETRIES =				3;
const MAX_READ_CHARS =				4000;

interface session
{
	id:			string;
	parentID:	string | null;
	title:		string | null;
	outcome:	string | null;
	busy:		number | null;
	idle:		number | null;
}

interface idleSession extends session
{
	outcome:	string;
	busy:		number;
	idle:		number;
}

interface sessionPage
{
	items:	any[];
	next:	string | null;
}

interface descendantScan
{
	descendants:	session[];
	error:			string | null;
}

interface toolCall
{
	name:	string;
	error:	string | null;
}

interface permission
{
	id:			string;
	sessionID:	string;
	action:		string;
	resources:	string[];
}

interface toolName
{
	node:	string;
	name:	string;
}

export function errorMessage(err: unknown): string
{
	return (err instanceof Error) ? err.message : "Erreur Inconnue";
}

function clean(text: string): string
{
	return text.replace(/\p{Cc}/gu, "").slice(0, 300);
}

function errorDetail(detail: unknown): string
{
	return clean((typeof detail === "string") ? detail : "Erreur Inconnue");
}

function toolKey(sessionID: string, id: string): string
{
	return `${sessionID}:${id}`;
}

function hasSession(data: any): boolean
{
	return data !== null && typeof data === "object" && typeof data.sessionID === "string";
}

function evictOldest(cache: Map<string, unknown>): void
{
	const oldest = cache.keys().next();
	if (!oldest.done)
		cache.delete(oldest.value);
}

function unref(timer: ReturnType<typeof setTimeout>): ReturnType<typeof setTimeout>
{
	if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function")
		timer.unref();
	return timer;
}

function sessionInfo(value: any): session
{
	assert(value !== null && typeof value === "object" && !Array.isArray(value), "Forme de session inconnue");
	assert(typeof value.id === "string", "Identifiant de session absent");
	return {
		id:			value.id,
		parentID:	(typeof value.parentID === "string" && value.parentID !== "") ? value.parentID : null,
		title:		(typeof value.title === "string" && value.title !== "") ? value.title : null,
		outcome:	(typeof value.outcome === "string") ? value.outcome : null,
		busy:		(typeof value.time?.busy === "number") ? value.time.busy : null,
		idle:		(typeof value.time?.idle === "number") ? value.time.idle : null,
	};
}

function sessionList(raw: any): sessionPage
{
	assert(raw !== null && typeof raw === "object" && Array.isArray(raw.data), "Forme de liste des sessions inconnue");
	assert(raw.cursor !== null && typeof raw.cursor === "object", "Curseur de liste des sessions absent");
	const next = raw.cursor.next;
	return { items: raw.data, next: (typeof next === "string" && next !== "") ? next : null };
}

function createdId(value: any): string
{
	assert(typeof value?.id === "string", "Identifiant de session absent");
	return value.id;
}

function contextMessages(value: any): any[]
{
	assert(Array.isArray(value), "Contexte de session invalide");
	return value;
}

function toolCalls(messages: any[]): toolCall[]
{
	const calls: toolCall[] = [];
	for (const message of messages)
	{
		if (message?.type !== "assistant" || !Array.isArray(message.content))
			continue;
		for (const part of message.content)
		{
			if (part?.type !== "tool")
				continue;
			assert(typeof part.name === "string", "Nom d'outil absent");
			if (part.state?.status !== "error")
			{
				calls.push({ name: part.name, error: null });
				continue;
			}
			calls.push({ name: part.name, error: errorDetail(part.state.error?.message) });
		}
	}
	return calls;
}

function permissionList(value: any): any[]
{
	assert(Array.isArray(value), "Liste des permissions en attente invalide");
	return value;
}

function permissionRequest(raw: any): permission
{
	assert(raw !== null && typeof raw === "object" && !Array.isArray(raw), "Forme de demande de permission inconnue");
	assert(typeof raw.id === "string", "Identifiant de demande de permission absent");
	assert(typeof raw.sessionID === "string", "Session de demande de permission absente");
	assert(typeof raw.action === "string", "Action de demande de permission absente");
	assert(Array.isArray(raw.resources), "Ressources de demande de permission absentes");
	for (const resource of raw.resources)
		assert(typeof resource === "string", "Ressource de demande de permission invalide");
	return {
		id:			raw.id,
		sessionID:	raw.sessionID,
		action:		raw.action,
		resources:	raw.resources,
	};
}

function agentInfo(raw: any): any
{
	assert(raw !== null && typeof raw === "object" && "data" in raw, "Forme de réponse de l'agent inconnue");
	return raw.data ?? null;
}

function isIdle(info: session): info is idleSession
{
	return info.outcome !== null && info.busy !== null && info.idle !== null && info.idle >= info.busy;
}

export async function validateAgent(ctx: any, agentType: string): Promise<void>
{
	let found: any;
	try
	{
		found = await ctx.agent.get({ agentID: agentType });
	}
	catch (err)
	{
		const message = errorMessage(err);
		if (/not found/i.test(message))
			throw new Error(`Agent inconnu : ${agentType}`);
		throw new Error(`Vérification de l'agent impossible : ${message}`);
	}
	if (agentInfo(found) === null)
		throw new Error(`Agent inconnu : ${agentType}`);
}

export function createEngine(ctx: any, emit: (event: string, data: any) => void)
{
	const pending = new Map<string, pendingPermission>();
	const launchedAt = new Map<string, number>();
	const parentCache = new Map<string, string | null>();
	const failedLookups = new Map<string, number>();
	const scanning = new Set<string>();
	const toolNames = new Map<string, toolName>();
	const recorded = new Map<string, Map<string, Map<string, string | null>>>();
	const startTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const wakeTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const stoppedSessions = new Map<string, number>();
	let reconciling = false;
	let disposed = false;

	function cancel(timers: Map<string, ReturnType<typeof setTimeout>>, sessionID: string): void
	{
		const timer = timers.get(sessionID);
		if (timer === undefined)
			return;
		clearTimeout(timer);
		timers.delete(sessionID);
	}

	function armStart(sessionID: string, delay: number): void
	{
		if (disposed)
			return;
		cancel(startTimers, sessionID);
		startTimers.set(sessionID, unref(setTimeout(() =>
		{
			startTimers.delete(sessionID);
			const launched = launchedAt.get(sessionID);
			if (launched === undefined)
				return;
			const remaining = launched + START_TIMEOUT_MS - Date.now();
			if (remaining >= 0)
			{
				armStart(sessionID, remaining + 1);
				return;
			}
			reconcileNode(sessionID).catch((err) =>
			{
				console.error(`Réconciliation du nœud impossible : ${errorMessage(err)}`);
			});
		}, delay)));
	}

	function armWake(sessionID: string, delay: number): void
	{
		if (disposed)
			return;
		cancel(wakeTimers, sessionID);
		wakeTimers.set(sessionID, unref(setTimeout(() =>
		{
			wakeTimers.delete(sessionID);
			void succeed(sessionID);
		}, delay)));
	}

	function dispose(): void
	{
		disposed = true;
		for (const sessionID of startTimers.keys())
			cancel(startTimers, sessionID);
		for (const sessionID of wakeTimers.keys())
			cancel(wakeTimers, sessionID);
		startTimers.clear();
		wakeTimers.clear();
		pending.clear();
		launchedAt.clear();
		parentCache.clear();
		failedLookups.clear();
		scanning.clear();
		toolNames.clear();
		recorded.clear();
		stoppedSessions.clear();
	}

	function release(sessionID: string): void
	{
		cancel(startTimers, sessionID);
		cancel(wakeTimers, sessionID);
		launchedAt.delete(sessionID);
		recorded.delete(sessionID);
		for (const [key, entry] of toolNames)
		{
			if (entry.node === sessionID)
				toolNames.delete(key);
		}
	}

	function publish(): void
	{
		emit("updated", { pipelines: listPipelines(), permissions: permissions() });
	}

	function schedule(owner: pipeline): void
	{
		for (const found of readyNodes(owner))
		{
			launch({ owner, found }).catch((err) =>
			{
				console.error(`Lancement du nœud impossible : ${errorMessage(err)}`);
			});
		}
	}

	async function launch(ref: nodeRef): Promise<void>
	{
		if (disposed)
			return;
		let sessionID: string | null = null;
		try
		{
			markLaunching(ref);
			publish();
			sessionID = createdId(await ctx.session.create({ agent: ref.found.agentType, title: `${ref.owner.name} : ${ref.found.name}` }));
			registerNodeSession(ref, sessionID);
			if (ref.found.status !== "running" || ref.found.agentId !== null)
				return;
			attachSession(ref, sessionID);
			launchedAt.set(sessionID, Date.now());
			recorded.set(sessionID, new Map());
			armStart(sessionID, START_TIMEOUT_MS);
			publish();
		}
		catch (err)
		{
			const message = `Lancement impossible : ${clean(errorMessage(err))}`;
			if (sessionID !== null && ref.found.agentId === sessionID)
			{
				finish(sessionID, "alert", message);
				return;
			}
			if (ref.found.status === "running" && ref.found.agentId === null)
			{
				finishNode(ref, "alert", message);
				publish();
			}
			return;
		}
		try
		{
			await ctx.session.prompt({ sessionID, text: ref.found.prompt });
		}
		catch (err)
		{
			finish(sessionID, "alert", `Envoi du prompt impossible : ${clean(errorMessage(err))}`);
		}
	}

	function belongsTo(requestSessionID: string, nodeSessionID: string): boolean
	{
		let current: string | null | undefined = requestSessionID;
		for (let depth = 0; depth <= MAX_PARENT_DEPTH; depth++)
		{
			if (current === nodeSessionID)
				return true;
			if (current === null || current === undefined)
				return false;
			current = parentCache.get(current);
		}
		return false;
	}

	function finish(sessionID: string, status: "done" | "alert", error: string | null): void
	{
		const ref = nodeOfSession(sessionID);
		if (ref === null || ref.found.status !== "running" || ref.found.agentId !== sessionID)
			return;
		finishNode(ref, status, error);
		for (const [id, request] of pending)
		{
			if (belongsTo(request.sessionID, sessionID))
				pending.delete(id);
		}
		release(sessionID);
		if (status === "alert")
			emit("alert", { pipeline: ref.owner.name, node: ref.found.name, error });
		publish();
		if (status === "done")
			schedule(ref.owner);
	}

	async function resolveNodeSession(sessionID: string): Promise<string | null>
	{
		let current = sessionID;
		for (let depth = 0; depth <= MAX_PARENT_DEPTH; depth++)
		{
			if (isNodeSession(current))
				return current;
			let parentID = parentCache.get(current);
			if (parentID === undefined)
			{
				const failedAt = failedLookups.get(current);
				if (failedAt !== undefined && Date.now() - failedAt < FAILED_LOOKUP_TTL_MS)
					throw new Error(`Lecture de la session ${current} impossible (échec récent)`);
				failedLookups.delete(current);
				try
				{
					parentID = sessionInfo(await ctx.session.get({ sessionID: current })).parentID;
				}
				catch (err)
				{
					if (failedLookups.size >= MAX_PARENT_CACHE)
						evictOldest(failedLookups);
					failedLookups.set(current, Date.now());
					throw err;
				}
				if (parentCache.size >= MAX_PARENT_CACHE)
					evictOldest(parentCache);
				parentCache.set(current, parentID);
			}
			if (parentID === null)
				return null;
			current = parentID;
		}
		return null;
	}

	async function listChildren(sessionID: string): Promise<session[]>
	{
		const children: session[] = [];
		let cursor: string | undefined;
		for (let pageIndex = 0; pageIndex < MAX_LIST_PAGES; pageIndex++)
		{
			const page = sessionList(await ctx.session.list({ parentID: sessionID, limit: LIST_PAGE_SIZE, cursor }));
			for (const item of page.items)
			{
				const child = sessionInfo(item);
				if (child.parentID === sessionID)
					children.push(child);
			}
			if (page.next === null || page.next === cursor)
				return children;
			cursor = page.next;
		}
		throw new Error("Trop de sous-agents à parcourir");
	}

	async function scanDescendants(sessionID: string): Promise<descendantScan>
	{
		const visited = new Set<string>([sessionID]);
		const descendants: session[] = [];
		let level: string[] = [sessionID];
		for (let depth = 0; level.length > 0; depth++)
		{
			const next: string[] = [];
			for (const parentID of level)
			{
				let children: session[];
				try
				{
					children = await listChildren(parentID);
				}
				catch (err)
				{
					return { descendants, error: errorMessage(err) };
				}
				for (const child of children)
				{
					if (visited.has(child.id))
						continue;
					if (depth >= MAX_PARENT_DEPTH)
						return { descendants, error: "Arborescence de sous-agents trop profonde" };
					visited.add(child.id);
					descendants.push(child);
					if (descendants.length > MAX_DESCENDANTS)
						return { descendants, error: `Trop de sous-agents (plus de ${MAX_DESCENDANTS})` };
					next.push(child.id);
				}
			}
			level = next;
		}
		return { descendants, error: null };
	}

	async function listDescendants(sessionID: string): Promise<session[]>
	{
		const scan = await scanDescendants(sessionID);
		if (scan.error !== null)
			throw new Error(scan.error);
		return scan.descendants;
	}

	async function ask(request: permission): Promise<void>
	{
		if (pending.has(request.id))
			return;
		const nodeSessionID = await resolveNodeSession(request.sessionID);
		if (nodeSessionID === null)
			return;
		const ref = nodeOfSession(nodeSessionID);
		if (ref === null || ref.found.status !== "running")
			return;
		pending.set(request.id,
		{
			id:				request.id,
			sessionID:		request.sessionID,
			ownerSessionID:	ref.owner.sessionID,
			pipelineName:	ref.owner.name,
			nodeName:		ref.found.name,
			action:			request.action,
			resources:		request.resources,
		});
		publish();
	}

	function lastFailure(last: Map<string, string | null>): string | null
	{
		for (const [name, error] of last)
		{
			if (error !== null)
				return `Outil en erreur : ${clean(name)} : ${error}`;
		}
		return null;
	}

	function toolFailure(messages: any[]): string | null
	{
		const last = new Map<string, string | null>();
		for (const call of toolCalls(messages))
			last.set(call.name, call.error);
		return lastFailure(last);
	}

	async function sessionFailure(nodeSessionID: string, sessionID: string): Promise<string | null>
	{
		const calls = recorded.get(nodeSessionID)?.get(sessionID);
		if (calls !== undefined)
			return lastFailure(calls);
		return toolFailure(contextMessages(await ctx.session.context({ sessionID })));
	}

	async function treeFailure(sessionID: string, descendants: session[]): Promise<string | null>
	{
		const own = await sessionFailure(sessionID, sessionID);
		if (own !== null)
			return own;
		for (const child of descendants)
		{
			const failure = await sessionFailure(sessionID, child.id);
			if (failure !== null)
				return `Sous-agent ${clean(child.title ?? child.id)} : ${failure}`;
		}
		return null;
	}

	async function succeed(sessionID: string): Promise<void>
	{
		if (disposed)
			return;
		const ref = nodeOfSession(sessionID);
		if (ref === null || ref.found.status !== "running" || scanning.has(sessionID))
			return;
		scanning.add(sessionID);
		try
		{
			const descendants = await listDescendants(sessionID);
			const failure = await treeFailure(sessionID, descendants);
			if (failure !== null)
			{
				finish(sessionID, "alert", failure);
				return;
			}
			let lastChildIdle = 0;
			for (const child of descendants)
			{
				if (!isIdle(child))
					return;
				if (child.idle > lastChildIdle)
					lastChildIdle = child.idle;
			}
			const node = sessionInfo(await ctx.session.get({ sessionID }));
			if (!isIdle(node))
				return;
			if (node.idle >= lastChildIdle)
			{
				finish(sessionID, "done", null);
				return;
			}
			if (Date.now() - lastChildIdle > WAKE_TIMEOUT_MS)
			{
				finish(sessionID, "alert", "Résultat de sous-agent non consommé");
				return;
			}
			armWake(sessionID, lastChildIdle + WAKE_TIMEOUT_MS - Date.now());
		}
		catch (err)
		{
			finish(sessionID, "alert", `Lecture du résultat impossible : ${clean(errorMessage(err))}`);
		}
		finally
		{
			scanning.delete(sessionID);
		}
	}

	function ignored(type: string): void
	{
		console.error(`Événement ${type} mal formé ignoré`);
	}

	async function record(sessionID: string, name: string, error: string | null): Promise<void>
	{
		const nodeSessionID = await resolveNodeSession(sessionID);
		if (nodeSessionID === null)
			return;
		const ref = nodeOfSession(nodeSessionID);
		if (ref === null || ref.found.status !== "running")
			return;
		const table = recorded.get(nodeSessionID);
		if (table === undefined)
			return;
		let calls = table.get(sessionID);
		if (calls === undefined)
		{
			calls = new Map();
			table.set(sessionID, calls);
		}
		calls.set(name, error);
	}

	async function handle(event: any): Promise<void>
	{
		if (disposed)
			return;
		const type = event?.type;
		const data = event?.data;
		const valid = data !== null && typeof data === "object";
		if (type === "session.tool.input.started")
		{
			if (!hasSession(data) || typeof data.id !== "string" || typeof data.name !== "string")
			{
				ignored(type);
				return;
			}
			const nodeSessionID = await resolveNodeSession(data.sessionID);
			if (nodeSessionID === null)
				return;
			const ref = nodeOfSession(nodeSessionID);
			if (ref === null || ref.found.status !== "running")
				return;
			if (toolNames.size >= MAX_TOOL_NAMES)
				evictOldest(toolNames);
			toolNames.set(toolKey(data.sessionID, data.id), { node: nodeSessionID, name: data.name });
			return;
		}
		if (type === "session.tool.success" || type === "session.tool.failed")
		{
			if (!hasSession(data) || typeof data.id !== "string")
			{
				ignored(type);
				return;
			}
			const key = toolKey(data.sessionID, data.id);
			const name = toolNames.get(key)?.name ?? "outil inconnu";
			toolNames.delete(key);
			if (type === "session.tool.success")
			{
				await record(data.sessionID, name, null);
				return;
			}
			await record(data.sessionID, name, errorDetail(data.error?.message));
			return;
		}
		if (type === "session.execution.started")
		{
			if (!hasSession(data))
			{
				ignored(type);
				return;
			}
			cancel(startTimers, data.sessionID);
			cancel(wakeTimers, data.sessionID);
			if (stoppedSessions.size === 0)
				return;
			const stoppedID = stoppedSessions.has(data.sessionID) ? data.sessionID : await resolveNodeSession(data.sessionID);
			if (stoppedID === null)
				return;
			const retries = stoppedSessions.get(stoppedID);
			if (retries === undefined || retries >= MAX_STOP_RETRIES)
				return;
			stoppedSessions.set(stoppedID, retries + 1);
			await interrupt(data.sessionID);
			return;
		}
		if (type === "session.execution.succeeded")
		{
			if (!hasSession(data))
			{
				ignored(type);
				return;
			}
			const nodeSessionID = await resolveNodeSession(data.sessionID);
			if (nodeSessionID !== null)
				await succeed(nodeSessionID);
			return;
		}
		if (type === "session.execution.failed")
		{
			if (!hasSession(data))
			{
				ignored(type);
				return;
			}
			finish(data.sessionID, "alert", `Échec : ${errorDetail(data.error?.message)}`);
			return;
		}
		if (type === "session.execution.interrupted")
		{
			if (!hasSession(data) || typeof data.reason !== "string")
			{
				ignored(type);
				return;
			}
			if (data.reason === "superseded")
				return;
			finish(data.sessionID, "alert", `Interrompu (${clean(data.reason)})`);
			return;
		}
		if (type === "permission.asked")
		{
			let request: permission;
			try
			{
				request = permissionRequest(data);
			}
			catch
			{
				ignored(type);
				return;
			}
			await ask(request);
			return;
		}
		if (type === "permission.replied")
		{
			if (!valid || typeof data.requestID !== "string")
			{
				ignored(type);
				return;
			}
			pending.delete(data.requestID);
			publish();
		}
	}

	async function reconcileOutcome(sessionID: string, info: session): Promise<void>
	{
		if (!isIdle(info))
		{
			const launched = launchedAt.get(sessionID);
			if (info.busy === null && launched !== undefined && Date.now() - launched > START_TIMEOUT_MS)
				finish(sessionID, "alert", "Démarrage non observé");
			return;
		}
		if (info.outcome === "succeeded")
		{
			await succeed(sessionID);
			return;
		}
		if (info.outcome === "failed")
		{
			finish(sessionID, "alert", "Échec (détecté par réconciliation)");
			return;
		}
		if (info.outcome === "interrupted")
			finish(sessionID, "alert", "Interrompu");
	}

	async function reconcileNode(sessionID: string): Promise<void>
	{
		let raw: any;
		try
		{
			raw = await ctx.session.get({ sessionID });
		}
		catch (err)
		{
			finish(sessionID, "alert", `Session introuvable : ${clean(errorMessage(err))}`);
			return;
		}
		await reconcileOutcome(sessionID, sessionInfo(raw));
		const requests = permissionList(await ctx.permission.list({ sessionID }));
		for (const request of requests)
			await ask(permissionRequest(request));
	}

	async function reconcile(): Promise<void>
	{
		if (disposed)
			return;
		for (const owner of listPipelines())
		{
			for (const item of owner.nodes)
			{
				if (item.status === "running" && item.agentId !== null)
					recorded.delete(item.agentId);
			}
		}
		if (reconciling)
			return;
		reconciling = true;
		try
		{
			const targets: string[] = [];
			for (const owner of listPipelines())
			{
				for (const item of owner.nodes)
				{
					if (item.status === "running" && item.agentId !== null)
						targets.push(item.agentId);
				}
			}
			for (const sessionID of targets)
			{
				try
				{
					await reconcileNode(sessionID);
				}
				catch (err)
				{
					console.error(`Réconciliation du nœud impossible : ${errorMessage(err)}`);
				}
			}
		}
		finally
		{
			reconciling = false;
		}
	}

	async function run(sessionID: string, pipelineId: string): Promise<pipeline>
	{
		const found = getPipeline(sessionID, pipelineId);
		for (const item of found.nodes)
			await validateAgent(ctx, item.agentType);
		const started = startPipeline(sessionID, pipelineId);
		publish();
		schedule(started);
		return started;
	}

	async function interrupt(sessionID: string): Promise<string | null>
	{
		try
		{
			await ctx.session.interrupt({ sessionID, resume: false });
			return null;
		}
		catch (err)
		{
			const message = errorMessage(err);
			console.error(`Interruption de la session ${sessionID} impossible : ${message}`);
			return `Sous-agent non interrompu : ${clean(message)}`;
		}
	}

	async function stop(sessionID: string): Promise<number>
	{
		const target = nodeOfSession(sessionID)?.owner.sessionID ?? sessionID;
		const { agentIds, stopped } = stopPipelines(target);
		for (const id of agentIds)
		{
			release(id);
			stoppedSessions.delete(id);
			if (stoppedSessions.size >= MAX_STOPPED_SESSIONS)
				evictOldest(stoppedSessions);
			stoppedSessions.set(id, 0);
		}
		for (const [id, request] of pending)
		{
			if (request.ownerSessionID === target)
				pending.delete(id);
		}
		publish();
		for (const id of agentIds)
		{
			const scan = await scanDescendants(id);
			if (scan.error !== null)
				console.error(`Lecture des sous-agents de la session ${id} impossible : ${scan.error}`);
			const targets: string[] = [id];
			for (const child of scan.descendants)
				targets.push(child.id);
			targets.push(id);
			const failures: string[] = [];
			for (const sessionToStop of targets)
			{
				const failure = await interrupt(sessionToStop);
				if (failure !== null)
					failures.push(failure);
			}
			const ref = nodeOfSession(id);
			if (ref === null)
				continue;
			for (const failure of failures)
				emit("alert", { pipeline: ref.owner.name, node: ref.found.name, error: failure });
		}
		return stopped;
	}

	async function reply(requestID: string, decision: string): Promise<void>
	{
		const decisions: readonly string[] = DECISIONS;
		if (!decisions.includes(decision))
			throw new Error(`Décision de permission inconnue : ${decision}`);
		const request = pending.get(requestID);
		if (request === undefined)
			throw new Error("Demande de permission introuvable ou déjà traitée");
		await ctx.permission.reply({ sessionID: request.sessionID, requestID, id: requestID, decision });
		pending.delete(requestID);
		publish();
	}

	function permissions(): pendingPermission[]
	{
		return Array.from(pending.values());
	}

	async function read(agentId: string): Promise<string>
	{
		let messages: any[];
		try
		{
			messages = contextMessages(await ctx.session.context({ sessionID: agentId }));
		}
		catch (err)
		{
			throw new Error(`Lecture de la session impossible : ${errorMessage(err)}`);
		}
		let text = "";
		for (const message of messages)
		{
			if (message?.type !== "assistant" || !Array.isArray(message.content))
				continue;
			let current = "";
			for (const part of message.content)
			{
				if (part?.type === "text" && typeof part.text === "string")
					current += part.text;
			}
			text = current;
		}
		if (text === "")
			return "Aucune réponse";
		if (text.length > MAX_READ_CHARS)
			return `${text.slice(0, MAX_READ_CHARS)}\n[tronqué]`;
		return text;
	}

	return { publish, run, stop, reply, handle, reconcile, permissions, dispose, read };
}
