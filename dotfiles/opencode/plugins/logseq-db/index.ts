import { NODE_DEFS, NOTIONS_SCHEMA } from "./nomenclature";
import { outline, read, search } from "./read";
import { edit, remove, restore, write } from "./write";

const NAMESPACE =	"logseq";
const OPTIONS =		{ namespace: NAMESPACE, codemode: false };

const PATH_INPUT =
{
	type:					"object",
	properties:
	{
		path:	{ type: "string", description: "Page ou Page > Titre > Titre > ..." },
	},
	required:				["path"],
	additionalProperties:	false,
};

export default
{
	id: "logseq-db",
	async setup(ctx: any)
	{
		async function allow(context: any, name: string, resources: string[]): Promise<void>
		{
			await ctx.permission.assert(
			{
				sessionID:	context.sessionID,
				agent:		context.agent,
				source:		{ type: "tool", messageID: context.messageID, id: context.id },
				action:		`${NAMESPACE}_${name}`,
				resources,
			});
		}

		await ctx.tool.transform((editor: any) =>
		{
			editor.namespace({ name: NAMESPACE, description: "Lecture et écriture des pages Logseq" });
			editor.add(
			{
				name:			"search",
				description:	"Recherche un texte dans les blocs ; renvoie au plus 30 lignes « Page > Titre > ... : ligne trouvée », chemin utilisable par read",
				input:
				{
					type:					"object",
					properties:
					{
						query:	{ type: "string" },
					},
					required:				["query"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "search", [input.query]);
					return { content: await search(input.query, context.signal) };
				},
			});
			editor.add(
			{
				name:			"outline",
				description:	"Renvoie les titres d'une page jusqu'à la profondeur donnée",
				input:
				{
					type:					"object",
					properties:
					{
						page:	{ type: "string" },
						depth:	{ type: "integer", minimum: 1 },
					},
					required:				["page", "depth"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "outline", [input.page]);
					return { content: await outline(input.page, input.depth, context.signal) };
				},
			});
			editor.add(
			{
				name:			"read",
				description:	"Renvoie en Markdown la page ou le sous-arbre désigné par le chemin",
				input:			PATH_INPUT,
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "read", [input.path]);
					return { content: await read(input.path, context.signal) };
				},
			});
			editor.add(
			{
				name:			"write",
				description:	"Ajoute à une page, sans doublon, un arbre de titres de niveau 2 à 4, puces et blocs code (crée la page si absente) et, si index est donné, ajoute [[page]] sous le titre de la page d'index ; nœud : titre { title, heading: 2|3|4, children? }, puce { title } seul, code { code: { lang, content } } seul",
				input:
				{
					type:					"object",
					$defs:					NODE_DEFS,
					properties:
					{
						page:		{ type: "string" },
						notions:	NOTIONS_SCHEMA,
						index:
						{
							type:					"object",
							properties:
							{
								page:		{ type: "string" },
								heading:	{ type: "string" },
							},
							required:				["page", "heading"],
							additionalProperties:	false,
						},
					},
					required:				["page", "notions"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const resources: string[] = [input.page];
					if (input.index !== undefined)
						resources.push(input.index.page);
					await allow(context, "write", resources);
					return { content: await write(input.page, input.notions, input.index, context.signal) };
				},
			});
			editor.add(
			{
				name:			"edit",
				description:	"Remplace le texte d'une puce ou d'un titre désigné par Page > Titre > ... > texte exact",
				input:
				{
					type:					"object",
					properties:
					{
						path:	{ type: "string" },
						text:	{ type: "string" },
					},
					required:				["path", "text"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "edit", [input.path]);
					return { content: await edit(input.path, input.text, context.signal) };
				},
			});
			editor.add(
			{
				name:			"remove",
				description:	"Supprime le bloc désigné par le chemin, ou la page si seul son nom est donné",
				input:			PATH_INPUT,
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "remove", [input.path]);
					return { content: await remove(input.path, context.signal) };
				},
			});
			editor.add(
			{
				name:			"restore",
				description:	"Restaure une page de la corbeille de Logseq, avec son contenu (keep) ou vide (empty) ; à n'appeler qu'après avoir demandé à l'utilisateur s'il garde le contenu",
				input:
				{
					type:					"object",
					properties:
					{
						page:		{ type: "string" },
						content:	{ type: "string", enum: ["keep", "empty"] },
					},
					required:				["page", "content"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "restore", [input.page]);
					return { content: await restore(input.page, input.content, context.signal) };
				},
			});
		});
	},
};
