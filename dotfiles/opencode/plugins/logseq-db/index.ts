import { createCard, deleteCard, editCard, enqueue, readCards } from "./card";
import { NODE_DEFS, NOTIONS_SCHEMA } from "./nomenclature";
import { outline, read, search } from "./read";
import { createTable, deleteTable, editTable, readTable } from "./table";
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

const PATH_PROPERTY =	{ type: "string", description: "Page > Titre > ... > titre qui porte le tableau" };
const INDEX_PROPERTY =	{ type: "integer", minimum: 1, description: "Rang du tableau sous ce titre, à partir de 1" };
const ROWS_PROPERTY =
{
	type:			"array",
	description:	"Lignes du tableau, avec la ligne d'en-tête en premier s'il y en a une ; même nombre de cellules partout",
	items:			{ type: "array", items: { type: "string" } },
};

const CARDS_PATH_PROPERTY =	{ type: "string", description: "Page > Titre > ... > titre qui porte les cartes" };
const QUESTION_PROPERTY =	{ type: "string", description: "Texte exact de la question de la carte" };
const FRONT_PROPERTY =		{ type: "string", description: "Question, sur une ligne" };
const BACK_PROPERTY =		{ type: "string", description: "Réponse, sur une ligne" };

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
				description:	"Ajoute à une page, sans doublon, un arbre de titres de niveau 2 à 4, puces et blocs code (crée la page si absente) et, si index est donné, ajoute [[page]] sous le titre de la page d'index ; nœud : titre { title, heading: 2|3|4, children? }, puce { title, numbered? }, code { code: { lang, content } } seul",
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
			editor.add(
			{
				name:			"create_table",
				description:	"Ajoute un tableau à la fin des enfants d'un titre",
				input:
				{
					type:					"object",
					properties:
					{
							path:	PATH_PROPERTY,
							rows:	ROWS_PROPERTY,
					},
					required:				["path", "rows"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "create_table", [input.path]);
					return { content: await createTable(input.path, input.rows, context.signal) };
				},
			});
			editor.add(
			{
				name:			"read_table",
				description:	"Renvoie en JSON les tableaux placés sous un titre",
				input:
				{
					type:					"object",
					properties:
					{
							path:	PATH_PROPERTY,
					},
					required:				["path"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "read_table", [input.path]);
					return { content: await readTable(input.path, context.signal) };
				},
			});
			editor.add(
			{
				name:			"edit_table",
				description:	"Remplace toutes les lignes d'un tableau",
				input:
				{
					type:					"object",
					properties:
					{
							path:	PATH_PROPERTY,
							index:	INDEX_PROPERTY,
							rows:	ROWS_PROPERTY,
					},
					required:				["path", "index", "rows"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "edit_table", [input.path]);
					return { content: await editTable(input.path, input.index, input.rows, context.signal) };
				},
			});
			editor.add(
			{
				name:			"delete_table",
				description:	"Supprime un tableau",
				input:
				{
					type:					"object",
					properties:
					{
							path:	PATH_PROPERTY,
							index:	INDEX_PROPERTY,
					},
					required:				["path", "index"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "delete_table", [input.path]);
					return { content: await deleteTable(input.path, input.index, context.signal) };
				},
			});
			editor.add(
			{
				name:			"create_card",
				description:	"Ajoute une carte de révision question/réponse à la fin des enfants d'un titre ; both_ways ajoute aussi la carte inverse, indépendante",
				input:
				{
					type:					"object",
					properties:
					{
							path:		CARDS_PATH_PROPERTY,
							front:		FRONT_PROPERTY,
							back:		BACK_PROPERTY,
							both_ways:	{ type: "boolean" },
					},
					required:				["path", "front", "back", "both_ways"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "create_card", [input.path]);
					return { content: await enqueue(() => createCard(input.path, input.front, input.back, input.both_ways, context.signal)) };
				},
			});
			editor.add(
			{
				name:			"read_cards",
				description:	"Renvoie en JSON les cartes placées sous un titre : recto, verso et présence de la carte inverse",
				input:
				{
					type:					"object",
					properties:
					{
							path:	CARDS_PATH_PROPERTY,
					},
					required:				["path"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "read_cards", [input.path]);
					return { content: await readCards(input.path, context.signal) };
				},
			});
			editor.add(
			{
				name:			"edit_card",
				description:	"Remplace la question et la réponse d'une carte, sans toucher la carte inverse",
				input:
				{
					type:					"object",
					properties:
					{
							path:		CARDS_PATH_PROPERTY,
							question:	QUESTION_PROPERTY,
							front:		FRONT_PROPERTY,
							back:		BACK_PROPERTY,
					},
					required:				["path", "question", "front", "back"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "edit_card", [input.path, input.question]);
					return { content: await enqueue(() => editCard(input.path, input.question, input.front, input.back, context.signal)) };
				},
			});
			editor.add(
			{
				name:			"delete_card",
				description:	"Supprime définitivement une carte et sa réponse, sans toucher la carte inverse",
				input:
				{
					type:					"object",
					properties:
					{
							path:		CARDS_PATH_PROPERTY,
							question:	QUESTION_PROPERTY,
					},
					required:				["path", "question"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					await allow(context, "delete_card", [input.path, input.question]);
					return { content: await enqueue(() => deleteCard(input.path, input.question, context.signal)) };
				},
			});
		});
	},
};
