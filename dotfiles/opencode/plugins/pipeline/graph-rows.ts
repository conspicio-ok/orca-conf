import { strict as assert } from "node:assert";
import { glyphOf, gutterMasks } from "./graph-gutter";
import { layoutOf, levelsOf, reducedOf } from "./graph-layout";
import type { graphNode } from "./graph-layout";

export type segment = [string, string | undefined];

export interface chip extends graphNode
{
	name:	string;
	status:	string;
	gate:	boolean;
	attempts?:	number;
}

interface nodeState
{
	mark:	string;
	color:	string;
}

const NODE_STATES: Record<string, nodeState> =
{
	todo:		{ mark: "○", color: "#3a3a40" },
	running:	{ mark: "●", color: "#2f4260" },
	waiting:	{ mark: "◆", color: "#4a4228" },
	alert:		{ mark: "✗", color: "#5a3a1e" },
	done:		{ mark: "✓", color: "#2f4a3a" },
};

function stateOf(status: string): nodeState
{
	return NODE_STATES[status] ?? NODE_STATES.todo;
}

function labelOf(item: chip): string
{
	const suffix = (item.attempts ?? 0) > 1 ? ` (${item.attempts})` : "";
	return ` ${stateOf(item.status).mark} ${item.name}${suffix} `;
}

function tailOf(item: chip): string
{
	return item.gate ? "╴" : "";
}

function labelWidth(item: chip): number
{
	return labelOf(item).length + tailOf(item).length;
}

function cellOf(item: chip | undefined, width: number, leftFill: string, rightFill: string, isPass: boolean): segment[]
{
	if (item === undefined)
		return [[(isPass ? "─" : " ").repeat(width), undefined]];

	const label = labelOf(item);
	const tail = tailOf(item);
	const used = labelWidth(item);
	assert(used <= width, "la colonne doit être au moins aussi large que le libellé");

	const left = Math.floor((width - used) / 2);

	const segments: segment[] =
	[
		[leftFill.repeat(left), undefined],
		[label, stateOf(item.status).color],
		[tail + rightFill.repeat(width - used - left), undefined],
	];

	return segments;
}

export function rowsOf(nodes: chip[]): segment[][]
{
	if (nodes.length === 0)
		return [];

	const columns = levelsOf(nodes);
	const { placed, passes, edges, height } = layoutOf(reducedOf(columns));
	const lastIndex = columns.length - 1;
	const hasParent = (level: number, slot: number) => level > 0 && edges[level - 1].some(item => item.to === slot);
	const hasChild = (level: number, slot: number) => level < lastIndex && edges[level].some(item => item.from === slot);
	const widths: number[] = [];

	for (const column of columns)
	{
		let width = 0;

		for (const item of column)
			width = Math.max(width, labelWidth(item));

		widths.push(width);
	}

	const gutters: number[][][] = [];

	for (const group of edges)
		gutters.push(gutterMasks(group, height));

	assert(gutters.length === lastIndex, "il doit y avoir une gouttière entre deux colonnes voisines");

	const rows: segment[][] = [];

	for (let row = 0; row < height; row++)
	{
		const segments: segment[] = [];

		for (let index = 0; index < columns.length; index++)
		{
			segments.push(
				...cellOf(
					columns[index].find(item => placed.get(item.id)?.start === row),
					widths[index] ?? 0,
					hasParent(index, row) ? "─" : " ",
					hasChild(index, row) ? "─" : " ",
					passes.has(`${index}:${row}`),
				),
			);

			const gutter = gutters[index]?.[row];

			if (index < lastIndex && gutter !== undefined)
			{
				const glyphs: string[] = [];

				for (const mask of gutter)
					glyphs.push(glyphOf(mask));

				segments.push([glyphs.join(""), undefined]);
			}
		}

		rows.push(segments);
	}

	return rows;
}

