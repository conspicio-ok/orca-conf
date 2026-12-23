import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const AGENTS = ["argos-cadrage", "argos-proprete", "argos-securite", "argos-asserts", "argos-execution", "themis", "seshat"];
const SOURCE = fileURLToPath(new URL("./audit-commun.md", import.meta.url));

function readSource(): string
{
	try
	{
		return readFileSync(SOURCE, "utf8").trim();
	}
	catch
	{
		return "";
	}
}

export default
{
	id: "audit-common",
	async setup(ctx: any)
	{
		await ctx.session.hook("context", (event: any) =>
		{
			if (!AGENTS.includes(event.agent))
				return;
			const text = readSource();
			if (!text)
				return;
			event.system.push({ type: "text", text });
		});
	},
};
