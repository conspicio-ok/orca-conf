import { randomUUID } from "node:crypto";
import { HEADING_PROPERTY, UUID_LINK } from "./logseq";

const MAX_HEADING =	4;
const NODE_REF =	{ $ref: "#/$defs/node" };

export interface code
{
	lang:		string;
	content:	string;
}

export interface pendingBlock
{
	marker:		string;
	content:	string;
	lang?:		string;
	numbered?:	boolean;
}

export interface node
{
	title:		string;
	heading?:	2 | 3 | 4;
	code?:		code;
	numbered?:	boolean;
	children?:	node[];
}

export interface batchBlock
{
	content:		string;
	properties?:	Record<string, number>;
	children?:		batchBlock[];
}

export const NODE_DEFS =
{
	node:
	{
		type:					"object",
		description:			"Trois formes : titre { title, heading: 2|3|4, children? } ; puce { title, numbered? } (numbered: élément de liste numérotée ; pas de champ text, pas de heading, pas d'enfant) ; code { code: { lang, content } } seul",
		properties:
		{
			title:		{ type: "string", description: "Texte d'un titre ou d'une puce, sur une ligne" },
			heading:	{ type: "integer", enum: [2, 3, 4], description: "Niveau d'un titre ; absent pour une puce" },
			code:
			{
				type:					"object",
				description:			"Bloc code, seul champ du nœud",
				properties:
				{
					lang:		{ type: "string" },
					content:	{ type: "string" },
				},
				required:				["lang", "content"],
				additionalProperties:	false,
			},
			numbered:	{ type: "boolean", description: "Puce d'une liste numérotée" },
			children:
			{
				type:			"array",
				description:	"Enfants d'un titre uniquement",
				items:			NODE_REF,
			},
		},
		additionalProperties:	false,
	},
};

export const NOTIONS_SCHEMA =
{
	type:	"array",
	items:	NODE_REF,
};

export function validateLine(text: string): string | null
{
	if (text.trim() === "")
		return "vide";
	if (text.includes("\n") || text.includes("\r"))
		return "multi-ligne";
	if (UUID_LINK.test(text))
		return "contenant un lien [[identifiant]] : écrire [[Nom de la page]]";
	return null;
}

export function sameCode(a: string, b: string): boolean
{
	return a.trim() === b.trim();
}

function sameNode(a: node, b: node): boolean
{
	if (a.code !== undefined || b.code !== undefined)
		return a.code !== undefined && b.code !== undefined && sameCode(a.code.content, b.code.content);
	return a.title === b.title;
}

function validateNode(item: node, parentHeading: number, label: string, errors: string[]): void
{
	if (item.code !== undefined)
	{
		if (item.title !== undefined || item.heading !== undefined || item.numbered !== undefined || item.children !== undefined)
			errors.push(`${label} : un bloc code ne porte que le champ code ; l'écrire comme enfant du titre : { title, heading, children: [{ code: { lang, content } }] }`);
		if (item.code.lang.trim() === "")
			errors.push(`${label} : code sans langage`);
		if (item.code.content.trim() === "")
			errors.push(`${label} : code vide`);
		return;
	}
	if (typeof item.title !== "string")
	{
		errors.push(`${label} : titre manquant (une puce s'écrit { title })`);
		return;
	}
	const titleError = validateLine(item.title);
	if (titleError !== null)
		errors.push(`${label} : texte ${titleError}`);
	if (item.numbered === true && item.heading !== undefined)
		errors.push(`${label} : un titre ne peut pas être numéroté`);
	if (item.heading === undefined)
	{
		if (item.children !== undefined && item.children.length > 0)
			errors.push(`${label} : une puce n'a pas d'enfant`);
		return;
	}
	if (item.heading < parentHeading || item.heading > MAX_HEADING)
		errors.push(`${label} : titre de niveau ${item.heading} sous un titre de niveau ${parentHeading}`);
	validateChildren(item.children ?? [], item.heading, `${label} > ${item.title}`, errors);
}

function validateChildren(children: node[], parentHeading: number, label: string, errors: string[]): void
{
	for (let i = 0; i < children.length; i++)
	{
		const item = children[i];
		const itemLabel = `${label}, enfant ${i + 1}`;
		validateNode(item, parentHeading, itemLabel, errors);
		for (let j = 0; j < i; j++)
		{
			if (sameNode(children[j], item))
			{
				errors.push(`${itemLabel} : doublon de l'enfant ${j + 1}`);
				break;
			}
		}
	}
}

export function validateNotions(notions: node[]): string[]
{
	const errors: string[] = [];
	if (notions.length > 1)
		errors.push("racine : une seule notion de niveau 2 par appel");
	for (let i = 0; i < notions.length; i++)
	{
		if (notions[i].heading !== 2)
			errors.push(`racine, enfant ${i + 1} : seuls les titres de niveau 2 sont acceptés à la racine ; pour compléter un titre existant, renvoyer la notion de niveau 2 entière avec ses titres à l'identique`);
	}
	validateChildren(notions, 2, "racine", errors);
	return errors;
}

export function toBatch(item: node, pending: pendingBlock[]): batchBlock
{
	if (item.code !== undefined)
	{
		const marker = `CODE-${randomUUID()}`;
		pending.push({ ...item.code, marker });
		return { content: marker };
	}
	if (item.numbered === true)
	{
		const marker = `ITEM-${randomUUID()}`;
		pending.push({ marker, content: item.title, numbered: true });
		return { content: marker };
	}
	if (item.heading === undefined)
		return { content: item.title };
	const children: batchBlock[] = [];
	for (const child of item.children ?? [])
		children.push(toBatch(child, pending));
	return (
	{
		content:	item.title,
		properties:	{ [HEADING_PROPERTY]: item.heading },
		children,
	});
}
