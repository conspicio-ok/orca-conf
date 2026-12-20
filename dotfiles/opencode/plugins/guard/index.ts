import { redactValue } from "./redact";

const CHARSET_RULE = "Écris uniquement avec l'alphabet latin et la ponctuation de la table ASCII (accents français permis). Interdits : tout autre alphabet, tiret cadratin et demi-cadratin (utilise -), guillemets et apostrophes typographiques (utilise \" et '), points de suspension en un caractère (utilise ...), espaces insécables, émojis et symboles décoratifs.";

export default
{
	id: "guard",
	async setup(ctx: any)
	{
		await ctx.session.hook("context", (event: any) =>
		{
			event.system.push({ type: "text", text: CHARSET_RULE });
		});
		await ctx.tool.hook("execute.after", (event: any) =>
		{
			if (event.status !== "completed")
				return;
			event.result = redactValue(event.result);
		});
	},
};
