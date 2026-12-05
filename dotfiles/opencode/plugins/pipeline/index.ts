import { strict as assert } from "node:assert";
import { PipelineRpc } from "./rpc";
import { createNode, createPipeline, deleteNode, deletePipeline, getNode, getPipeline, listNodes, listPipelines, NODE_STATUSES, tickTurn, updateNode, updatePipeline } from "./store";

const NAMESPACE =	"flow";
const OPTIONS =		{ namespace: NAMESPACE, codemode: false };

const RESUBSCRIBE_DELAY_MS = 1000;

export default
{
	id: "pipeline",
	async setup(ctx: any)
	{
		const registration = await ctx.rpc.register(PipelineRpc,
		{
			snapshot:	async () => ({ pipelines: listPipelines() }),
			clear:		async (input: { sessionID: string; name: string }) =>
			{
				let removed = 0;
				const initial = listPipelines();
				const keptIds: string[] = [];
				for (const item of initial)
				{
					if (item.sessionID !== input.sessionID || item.name !== input.name)
						keptIds.push(item.id);
				}
				for (const item of listPipelines())
				{
					if (item.sessionID !== input.sessionID || item.name !== input.name)
						continue;
					deletePipeline(item.sessionID, item.id);
					removed += 1;
				}
				const remaining = listPipelines();
				const remainingIds = new Set<string>();
				for (const item of remaining)
				{
					assert(item.sessionID !== input.sessionID || item.name !== input.name, "Pipeline à supprimer encore présente");
					remainingIds.add(item.id);
				}
				assert(removed === initial.length - remaining.length, "Nombre de pipelines supprimées incohérent");
				for (const id of keptIds)
				{
					assert(remainingIds.has(id), "Pipeline à conserver supprimée");
				}
				publish();
				return { removed };
			},
		});

		function publish(): void
		{
			registration.events.emit("updated", { pipelines: listPipelines() });
		}

		async function rootSession(sessionID: string): Promise<string>
		{
			const result = await ctx.session.get({ sessionID });
			const parentID = result?.parentID ?? result?.data?.parentID;
			if (typeof parentID === "string" && parentID !== "")
				throw new Error("Un sous-agent ne peut pas utiliser les pipelines");
			return sessionID;
		}

		await ctx.tool.transform((editor: any) =>
		{
			editor.namespace({ name: NAMESPACE, description: "Création et suivi des pipelines d'agents" });
			editor.add(
			{
				name:			"pipeline_create",
				description:	"Crée une pipeline vide rattachée à la session courante et la renvoie en JSON",
				input:
				{
					type:					"object",
					properties:
					{
						name:	{ type: "string" },
					},
					required:				["name"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const created = createPipeline(await rootSession(context.sessionID), input.name);
					publish();
					return { content: JSON.stringify(created, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"pipeline_get",
				description:	"Renvoie en JSON la pipeline désignée par son identifiant",
				input:
				{
					type:					"object",
					properties:
					{
						id:	{ type: "string" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					return { content: JSON.stringify(getPipeline(await rootSession(context.sessionID), input.id), null, "\t") };
				},
			});
			editor.add(
			{
				name:			"pipeline_list",
				description:	"Renvoie en JSON les pipelines de la session courante",
				input:
				{
					type:					"object",
					properties:				{},
					required:				[],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const sessionID = await rootSession(context.sessionID);
					const owned = [];
					for (const found of listPipelines())
					{
						if (found.sessionID === sessionID)
							owned.push(found);
					}
					return { content: JSON.stringify(owned, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"pipeline_update",
				description:	"Renomme une pipeline et la renvoie en JSON",
				input:
				{
					type:					"object",
					properties:
					{
						id:		{ type: "string" },
						name:	{ type: "string" },
					},
					required:				["id", "name"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const updated = updatePipeline(await rootSession(context.sessionID), input.id, input.name);
					publish();
					return { content: JSON.stringify(updated, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"pipeline_delete",
				description:	"Supprime la pipeline désignée par son identifiant",
				input:
				{
					type:					"object",
					properties:
					{
						id:	{ type: "string" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					deletePipeline(await rootSession(context.sessionID), input.id);
					publish();
					return { content: `Pipeline supprimée : ${input.id}` };
				},
			});
			editor.add(
			{
				name:			"node_create",
				description:	"Crée un nœud dans une pipeline et le renvoie en JSON ; sans parent, le nœud est accroché à l'entrée de la pipeline ; parents choisis parmi les nœuds de la même pipeline",
				input:
				{
					type:					"object",
					properties:
					{
						pipelineId:	{ type: "string" },
						name:		{ type: "string" },
						agentType:	{ type: "string" },
						files:		{ type: "array", items: { type: "string" } },
						deps:		{ type: "array", items: { type: "string" } },
						gate:		{ type: "boolean" },
					},
					required:				["pipelineId", "name", "agentType"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const created = createNode(await rootSession(context.sessionID), input.pipelineId, input.name, input.agentType, input.files ?? [], input.deps ?? [], input.gate ?? false);
					publish();
					return { content: JSON.stringify(created, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"node_get",
				description:	"Renvoie en JSON le nœud désigné par son identifiant",
				input:
				{
					type:					"object",
					properties:
					{
						id:	{ type: "string" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					return { content: JSON.stringify(getNode(await rootSession(context.sessionID), input.id), null, "\t") };
				},
			});
			editor.add(
			{
				name:			"node_list",
				description:	"Renvoie en JSON les nœuds de la pipeline désignée par son identifiant",
				input:
				{
					type:					"object",
					properties:
					{
						pipelineId:	{ type: "string" },
					},
					required:				["pipelineId"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					return { content: JSON.stringify(listNodes(await rootSession(context.sessionID), input.pipelineId), null, "\t") };
				},
			});
			editor.add(
			{
				name:			"node_update",
				description:	"Modifie un nœud et le renvoie en JSON ; parents choisis parmi les nœuds de la même pipeline ; gate ne peut qu'être activé",
				input:
				{
					type:					"object",
					properties:
					{
						id:			{ type: "string" },
						name:		{ type: "string" },
						agentType:	{ type: "string" },
						files:		{ type: "array", items: { type: "string" } },
						deps:		{ type: "array", items: { type: "string" } },
						status:		{ type: "string", enum: NODE_STATUSES },
						gate:		{ type: "boolean" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					if (input.name === undefined && input.agentType === undefined && input.files === undefined && input.deps === undefined && input.status === undefined && input.gate === undefined)
						throw new Error("Indiquer au moins un champ à modifier");
					const updated = updateNode(await rootSession(context.sessionID), input.id,
					{
						name:		input.name,
						agentType:	input.agentType,
						files:		input.files,
						deps:		input.deps,
						status:		input.status,
						gate:		input.gate,
					});
					publish();
					return { content: JSON.stringify(updated, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"node_delete",
				description:	"Supprime le nœud désigné par son identifiant",
				input:
				{
					type:					"object",
					properties:
					{
						id:	{ type: "string" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					deleteNode(await rootSession(context.sessionID), input.id);
					publish();
					return { content: `Nœud supprimé : ${input.id}` };
				},
			});
		});

		async function watchTurns(signal: AbortSignal): Promise<void>
		{
			for (;;)
			{
				if (signal.aborted)
					return;
				try
				{
					for await (const event of ctx.event.subscribe({ types: ["session.inbox.enqueued"], signal }))
					{
						try
						{
							const data = event.data;
							if (data.item?.type === "user" && tickTurn(data.sessionID))
								publish();
						}
						catch (err)
						{
							console.error(`Traitement d'un événement de session impossible : ${(err instanceof Error) ? err.message : "Erreur Inconnue"}`);
						}
					}
					if (signal.aborted)
						return;
					console.error(`Flux d'événements de session terminé, réabonnement dans ${RESUBSCRIBE_DELAY_MS} ms`);
				}
				catch (err)
				{
					if (signal.aborted)
						return;
					console.error(`Flux d'événements de session en erreur, réabonnement dans ${RESUBSCRIBE_DELAY_MS} ms : ${(err instanceof Error) ? err.message : "Erreur Inconnue"}`);
				}
				await new Promise((resolve) => setTimeout(resolve, RESUBSCRIBE_DELAY_MS));
			}
		}

		const controller = new AbortController();
		void watchTurns(controller.signal);
		return () => controller.abort();
	},
};

