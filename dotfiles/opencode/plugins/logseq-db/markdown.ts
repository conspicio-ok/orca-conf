import type { block } from "./logseq";

export function toMarkdown(blocks: block[], depth: number = 0): string
{
	const lines: string[] = [];
	const indent = "  ".repeat(depth);
	for (const item of blocks)
	{
		const parts = item.title.split("\n");
		if (item.displayType === "code")
		{
			lines.push(`${indent}- \`\`\`${item.lang ?? ""}`);
			for (const part of parts)
				lines.push(`${indent}  ${part}`);
			lines.push(`${indent}  \`\`\``);
		}
		else
		{
			const prefix = (item.heading !== undefined) ? `${"#".repeat(item.heading)} ` : "";
			lines.push(`${indent}- ${prefix}${parts[0]}`);
			for (let i = 1; i < parts.length; i++)
				lines.push(`${indent}  ${parts[i]}`);
		}
		if (item.children.length > 0)
			lines.push(toMarkdown(item.children, depth + 1));
	}
	return lines.join("\n");
}
