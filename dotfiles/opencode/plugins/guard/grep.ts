import { isSensitive } from "./sensitive";

const PATH_LINE =	/^\S.*:$/;
const MATCH_LINE =	/^\s+Line \d+:/;
const SUMMARY =		/^Found \d+ matches?/;

function filterText(text: string): string
{
	const kept: string[] = [];
	let skipping = false;
	let matches = 0;
	for (const line of text.split("\n"))
	{
		if (PATH_LINE.test(line))
			skipping = isSensitive(line.slice(0, -1));
		if (skipping)
			continue;
		if (MATCH_LINE.test(line))
			matches++;
		kept.push(line);
	}
	return kept.join("\n").replace(SUMMARY, `Found ${matches} match${(matches === 1) ? "" : "es"}`);
}

function countMatches(content: any[]): number
{
	let total = 0;
	for (const item of content)
	{
		if (item === null || typeof item !== "object" || typeof item.text !== "string")
			continue;
		for (const line of item.text.split("\n"))
		{
			if (MATCH_LINE.test(line))
				total++;
		}
	}
	return total;
}

export function filterGrep(result: any): any
{
	if (typeof result === "string")
		return filterText(result);
	if (result === null || typeof result !== "object" || !Array.isArray(result.content))
		return result;
	for (const item of result.content)
	{
		if (item !== null && typeof item === "object" && typeof item.text === "string")
			item.text = filterText(item.text);
	}
	if (result.metadata !== null && typeof result.metadata === "object" && typeof result.metadata.matches === "number")
		result.metadata.matches = countMatches(result.content);
	return result;
}
