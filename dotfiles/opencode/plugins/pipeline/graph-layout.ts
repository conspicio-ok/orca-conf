import { strict as assert } from "node:assert";

export interface graphNode
{
	id:		string;
	deps:	string[];
}

export interface edge
{
	from:	number;
	to:		number;
	isJoin:	boolean;
}

export interface layout
{
	placed:	Map<string, { start: number; }>;
	passes:	Set<string>;
	edges:	edge[][];
	height:	number;
}

interface slot
{
	id:			string;
	isPass:		boolean;
	parents:	string[];
}

export function levelsOf<T extends graphNode>(list: T[]): T[][]
{
	const byId = new Map<string, T>();
	for (const task of list)
		byId.set(task.id, task);
	const memo = new Map<string, number>();
	const open = new Set<string>();
	function levelOf(task: T): number
	{
		const known = memo.get(task.id);
		if (known !== undefined)
			return known;
		if (open.has(task.id))
			return 0;
		open.add(task.id);
		const parents: T[] = [];
		for (const dep of task.deps)
		{
			const parent = byId.get(dep);
			if (parent !== undefined)
				parents.push(parent);
		}
		let level = 0;
		if (parents.length !== 0)
		{
			const parentLevels: number[] = [];
			for (const parent of parents)
				parentLevels.push(levelOf(parent));
			level = 1 + Math.max(...parentLevels);
		}
		open.delete(task.id);
		memo.set(task.id, level);
		return level;
	}
	const columns: T[][] = [];
	for (const task of list)
	{
		const level = levelOf(task);
		if (columns[level] === undefined)
			columns[level] = [];
		columns[level].push(task);
	}
	const compacted: T[][] = [];
	for (const column of columns)
		if (column !== undefined)
			compacted.push(column);
	let count = 0;
	for (const column of compacted)
		count += column.length;
	assert(count === list.length, "chaque nœud doit être dans une colonne");
	return compacted;
}

export function reducedOf<T extends graphNode>(columns: T[][]): T[][]
{
	const levelById = new Map<string, number>();
	const byId = new Map<string, T>();
	for (let index = 0; index < columns.length; index++)
	{
		for (const task of columns[index])
		{
			levelById.set(task.id, index);
			byId.set(task.id, task);
		}
	}
	const memo = new Map<string, Set<string>>();
	function forwardOf(task: T, level: number): string[]
	{
		const forward: string[] = [];
		for (const dep of new Set(task.deps))
		{
			const depLevel = levelById.get(dep);
			if (depLevel !== undefined && depLevel < level)
				forward.push(dep);
		}
		return forward;
	}
	function ancestorsOf(id: string): Set<string>
	{
		const known = memo.get(id);
		if (known !== undefined)
			return known;
		const ancestors = new Set<string>();
		const task = byId.get(id);
		if (task !== undefined)
		{
			for (const dep of forwardOf(task, levelById.get(id) ?? 0))
			{
				ancestors.add(dep);
				for (const ancestor of ancestorsOf(dep))
					ancestors.add(ancestor);
			}
		}
		memo.set(id, ancestors);
		return ancestors;
	}
	const reduced: T[][] = [];
	for (let level = 0; level < columns.length; level++)
	{
		const column: T[] = [];
		for (const task of columns[level])
		{
			const forward = forwardOf(task, level);
			const deps: string[] = [];
			for (const dep of forward)
				if (!forward.some(other => other !== dep && ancestorsOf(other).has(dep)))
					deps.push(dep);
			column.push({ ...task, deps });
		}
		assert(column.length === columns[level].length, "la réduction doit conserver les nœuds de chaque colonne");
		reduced.push(column);
	}
	assert(reduced.length === columns.length, "la réduction doit conserver le nombre de colonnes");
	return reduced;
}

export function layoutOf(columns: graphNode[][]): layout
{
	assert(columns.length >= 1, "le graphe doit avoir au moins une colonne");
	const levelById = new Map<string, number>();
	for (let index = 0; index < columns.length; index++)
		for (const task of columns[index])
			levelById.set(task.id, index);
	const nodes: slot[][] = [];
	for (const column of columns)
	{
		const slots: slot[] = [];
		for (const task of column)
			slots.push({ id: task.id, isPass: false, parents: [] });
		nodes.push(slots);
	}
	const passSource = new Map<string, string>();
	for (let level = 0; level < columns.length; level++)
	{
		for (let position = 0; position < columns[level].length; position++)
		{
			const task = columns[level][position];
			for (const dep of new Set(task.deps))
			{
				const depLevel = levelById.get(dep);
				if (depLevel === undefined || depLevel >= level)
					continue;
				let previous = dep;
				for (let passLevel = depLevel + 1; passLevel < level; passLevel += 1)
				{
					const id = `${dep}>${task.id}@${passLevel}`;
					nodes[passLevel].push({ id, isPass: true, parents: [previous] });
					passSource.set(id, dep);
					previous = id;
				}
				nodes[level][position].parents.push(previous);
			}
		}
	}
	const starts = new Map<string, number>();
	const childrenOf = new Map<string, string[]>();
	function centerOf(ids: string[]): number
	{
		const positions: number[] = [];
		for (const id of ids)
			positions.push(starts.get(id) ?? 0);
		return Math.round((Math.min(...positions) + Math.max(...positions)) / 2);
	}
	for (const column of nodes)
	{
		for (const node of column)
		{
			for (const parent of node.parents)
			{
				const children = childrenOf.get(parent) ?? [];
				children.push(node.id);
				childrenOf.set(parent, children);
			}
		}
	}
	for (const column of nodes)
	{
		function desiredOf(node: slot): number
		{
			if (node.parents.length !== 1)
				return node.parents.length === 0 ? 0 : centerOf(node.parents);
			const siblings = childrenOf.get(node.parents[0]) ?? [node.id];
			return (starts.get(node.parents[0]) ?? 0) + 2 * siblings.indexOf(node.id) - (siblings.length - 1);
		}
		let nextFree = -Infinity;
		const realNodes: slot[] = [];
		const passNodes: slot[] = [];
		for (const node of column)
		{
			if (node.isPass)
			{
				passNodes.push(node);
				continue;
			}
			realNodes.push(node);
		}
		const taken: number[] = [];
		for (const node of realNodes.sort((a, b) => desiredOf(a) - desiredOf(b)))
		{
			const start = Math.max(desiredOf(node), nextFree);
			starts.set(node.id, start);
			taken.push(start);
			nextFree = start + 2;
		}
		function sourceRowOf(node: slot): number
		{
			return starts.get(passSource.get(node.id) ?? "") ?? 0;
		}
		function isFree(row: number): boolean
		{
			return taken.every(start => Math.abs(start - row) >= 2);
		}
		for (const node of passNodes.sort((a, b) => sourceRowOf(a) - sourceRowOf(b)))
		{
			const row = sourceRowOf(node);
			let start = row;
			for (let offset = 0; offset <= 2 * taken.length + 2; offset += 1)
			{
				if (isFree(row + offset))
				{
					start = row + offset;
					break;
				}
				if (isFree(row - offset))
				{
					start = row - offset;
					break;
				}
			}
			starts.set(node.id, start);
			taken.push(start);
		}
	}
	const lowest = Math.min(...starts.values());
	function startOf(id: string): number
	{
		return (starts.get(id) ?? 0) - lowest;
	}
	const placed = new Map<string, { start: number; }>();
	for (const column of columns)
		for (const task of column)
			placed.set(task.id, { start: startOf(task.id) });
	const passes = new Set<string>();
	for (let level = 0; level < nodes.length; level++)
		for (const node of nodes[level])
			if (node.isPass)
				passes.add(`${level}:${startOf(node.id)}`);
	const edges: edge[][] = [];
	for (let level = 1; level < nodes.length; level++)
	{
		const columnEdges: edge[] = [];
		for (const node of nodes[level])
			for (const parent of node.parents)
				columnEdges.push({ from: startOf(parent), to: startOf(node.id), isJoin: node.parents.length > 1 });
		edges.push(columnEdges);
	}
	const heights: number[] = [];
	for (const id of starts.keys())
		heights.push(startOf(id) + 1);
	const height = Math.max(...heights);
	assert(Number.isInteger(height) && height >= 1, "la hauteur doit être un entier fini supérieur ou égal à 1");
	assert(edges.length === columns.length - 1, "il doit y avoir un groupe d'arêtes entre deux colonnes voisines");
	for (const column of columns)
	{
		for (const task of column)
		{
			const start = placed.get(task.id)?.start;
			assert(start !== undefined && start >= 0 && start < height, "chaque nœud doit être placé dans la hauteur du graphe");
		}
	}
	for (const columnEdges of edges)
		for (const { from, to } of columnEdges)
			assert(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from < height && to >= 0 && to < height, "chaque arête doit rester dans la hauteur du graphe");
	return { placed, passes, edges, height };
}

