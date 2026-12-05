import { strict as assert } from "node:assert";
import type { edge } from "./graph-layout";

const UP	= 1;
const DOWN	= 2;
const LEFT	= 4;
const RIGHT	= 8;
const CROSS	= 16;

interface span
{
	start:		number;
	end:		number;
	isJoin:		boolean;
	sources:	number[];
	targets:	number[];
}

const GLYPHS: Record<number, string> =
{
	[LEFT | RIGHT]:				"─",
	[UP | DOWN]:				"│",
	[RIGHT | DOWN]:				"┌",
	[LEFT | DOWN]:				"┐",
	[RIGHT | UP]:				"└",
	[LEFT | UP]:				"┘",
	[UP | DOWN | RIGHT]:		"├",
	[UP | DOWN | LEFT]:			"┤",
	[LEFT | RIGHT | DOWN]:		"┬",
	[LEFT | RIGHT | UP]:		"┴",
	[UP | DOWN | LEFT | RIGHT]:	"┼",
	[CROSS]:					"│",
};

export function glyphOf(mask: number): string
{
	if (mask === 0)
		return " ";

	return GLYPHS[mask] ?? (mask & (UP | DOWN) ? "│" : "─");
}

function groupOf(item: edge): string
{
	return item.isJoin ? `join-${item.to}` : `split-${item.from}`;
}

function isBetween(row: number, interval: span): boolean
{
	return row > interval.start && row < interval.end;
}

function mustPrecede(left: span, right: span): boolean
{
	for (const row of right.targets)
	{
		if (isBetween(row, left))
			return true;
	}

	for (const row of left.sources)
	{
		if (isBetween(row, right))
			return true;
	}

	return false;
}

function colorIntervals(intervals: [string, span][], firstTrack: number, stride: number, tracks: Map<string, number>): number
{
	const ordered = [...intervals].sort((a, b) => a[1].start - b[1].start);
	const placed: [span, number][] = [];
	const done = new Set<string>();
	let count = 0;

	for (let round = 0; round < ordered.length; round += 1)
	{
		let chosen: [string, span] | undefined;
		let fallback: [string, span] | undefined;

		for (const entry of ordered)
		{
			if (done.has(entry[0]))
				continue;

			fallback ??= entry;

			let blocked = false;

			for (const other of ordered)
			{
				if (other !== entry && !done.has(other[0]) && mustPrecede(other[1], entry[1]))
				{
					blocked = true;
					break;
				}
			}

			if (blocked)
				continue;

			chosen = entry;
			break;
		}

		const pick = chosen ?? fallback;

		if (pick === undefined)
			break;

		const [group, current] = pick;
		let index = 0;

		for (const [other, track] of placed)
		{
			if (mustPrecede(other, current))
				index = Math.max(index, track + 1);
		}

		for (const [other, track] of [...placed].sort((a, b) => a[1] - b[1]))
		{
			if (track === index && other.start <= current.end && current.start <= other.end)
				index += 1;
		}

		done.add(group);
		placed.push([current, index]);
		count = Math.max(count, index + 1);
		tracks.set(group, firstTrack + index * stride);
	}

	return count * stride;
}

function trackPlan(edges: edge[]): { tracks: Map<string, number>; length: number; }
{
	const spans = new Map<string, span>();

	for (const item of edges)
	{
		if (item.from === item.to)
			continue;

		const group = groupOf(item);
		const current = spans.get(group) ??
		{
			start:		Infinity,
			end:		-Infinity,
			isJoin:		item.isJoin,
			sources:	[],
			targets:	[],
		};
		current.start = Math.min(current.start, item.from, item.to);
		current.end = Math.max(current.end, item.from, item.to);
		current.sources.push(item.from);
		current.targets.push(item.to);
		spans.set(group, current);
	}

	const intervalsOf = (isJoin: boolean) =>
	{
		const intervals: [string, span][] = [];

		for (const entry of spans)
		{
			if (entry[1].isJoin === isJoin)
				intervals.push(entry);
		}

		return intervals;
	};
	const tracks = new Map<string, number>();
	const splitCount = colorIntervals(intervalsOf(false), 0, 2, tracks);
	const joinCount = colorIntervals(intervalsOf(true), splitCount, 1, tracks);

	return { tracks, length: Math.max(1, splitCount + joinCount) };
}

export function gutterMasks(edges: edge[], height: number): number[][]
{
	assert(Number.isInteger(height) && height >= 1, "la hauteur doit être un entier fini supérieur ou égal à 1");

	for (const { from, to } of edges)
		assert(from >= 0 && from < height && to >= 0 && to < height, "chaque arête doit rester dans la hauteur de la gouttière");

	const { tracks, length } = trackPlan(edges);
	const cells: Map<string, number>[][] = [];

	for (let row = 0; row < height; row += 1)
	{
		const line: Map<string, number>[] = [];

		for (let x = 0; x < length; x += 1)
			line.push(new Map());

		cells.push(line);
	}

	const mark = (row: number, x: number, group: string, mask: number) =>
	{
		cells[row][x].set(group, (cells[row][x].get(group) ?? 0) | mask);
	};

	for (const { from, to, isJoin } of edges)
	{
		if (from === to)
		{
			for (let x = 0; x < length; x += 1)
				mark(from, x, `straight-${from}`, LEFT | RIGHT);

			continue;
		}

		const isDown = to > from;
		const toward = isDown ? DOWN : UP;
		const back = isDown ? UP : DOWN;
		const [top, bottom] = isDown ? [from, to] : [to, from];
		const group = groupOf({ from, to, isJoin });
		const track = tracks.get(group) ?? 0;

		assert(track < length, "la piste d'une arête doit tenir dans la gouttière");

		for (let x = 0; x < track; x += 1)
			mark(from, x, group, LEFT | RIGHT);

		mark(from, track, group, LEFT | toward);
		mark(to, track, group, back | RIGHT);

		for (let row = top + 1; row < bottom; row += 1)
			mark(row, track, group, UP | DOWN);

		for (let x = track + 1; x < length; x += 1)
			mark(to, x, group, LEFT | RIGHT);
	}

	const masks: number[][] = [];

	for (const line of cells)
	{
		const row: number[] = [];

		for (const cell of line)
		{
			let mask = 0;
			let hasHorizontal = false;
			let hasVertical = false;

			for (const value of cell.values())
			{
				mask |= value;
				hasHorizontal ||= value === (LEFT | RIGHT);
				hasVertical ||= value === (UP | DOWN);
			}

			row.push(hasHorizontal && hasVertical ? CROSS : mask);
		}

		assert(row.length === length, "les lignes de la gouttière doivent avoir la même longueur");
		masks.push(row);
	}

	assert(masks.length === height, "la gouttière doit compter une ligne par rangée");

	return masks;
}

