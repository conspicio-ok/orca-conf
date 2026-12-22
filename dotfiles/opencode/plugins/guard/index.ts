import { filterGrep } from "./grep";
import { commandTouchesSensitive, isSensitive } from "./sensitive";

const GUARDED_ACTIONS = ["read", "edit", "write", "patch", "shell"];

const CHARSET_RULE = "Écris uniquement avec l'alphabet latin et la ponctuation de la table ASCII (accents français permis). Interdits : tout autre alphabet, tiret cadratin et demi-cadratin (utilise -), guillemets et apostrophes typographiques, dont les guillemets français (utilise \" et '), points de suspension en un caractère (utilise ...), flèches (utilise ->), espaces insécables, émojis et symboles décoratifs. Exception : les lettres grecques et les symboles mathématiques sont permis pour noter une formule ; un nom grec s'écrit en lettres latines (epsilon, jamais la lettre grecque).";

export default
{
	id: "guard",
	async setup(ctx: any)
	{
		await ctx.session.hook("context", (event: any) =>
		{
			event.system.push({ type: "text", text: CHARSET_RULE });
		});
		await ctx.permission.hook("evaluate", (event: any) =>
		{
			if (!GUARDED_ACTIONS.includes(event.action))
				return;
			const resources = event.resources ?? [];
			for (const resource of resources)
			{
				if (typeof resource !== "string")
					continue;
				const touches = (event.action === "shell") ? commandTouchesSensitive(resource) : isSensitive(resource);
				if (!touches)
					continue;
				event.effect = "deny";
				event.message = "Accès à un fichier sensible interdit";
				return;
			}
		});
		await ctx.tool.hook("execute.after", (event: any) =>
		{
			if (event.status !== "completed" || event.tool !== "grep")
				return;
			event.result = filterGrep(event.result);
		});
	},
};
