import { strict as assert } from "node:assert";
import { createEngine, errorMessage, validateAgent } from "./engine";
import { PipelineRpc } from "./rpc";
import { createNode, createPipeline, deleteNode, deletePipeline, getNode, getPipeline, hasRunningNode, isNodeSession, listNodes, listPipelines, NODE_STATUSES, resolveNode, tickTurn, updateNode, updatePipeline } from "./store";

const NAMESPACE =	"flow";
const OPTIONS =		{ namespace: NAMESPACE, codemode: false };

const RESUBSCRIBE_DELAY_MS = 1000;
const MAX_RESUBSCRIBE_DELAY_MS = 30000;

const SUBSCRIBED_EVENTS =
[
	"session.inbox.enqueued",
	"session.execution.started",
	"session.execution.succeeded",
	"session.execution.failed",
	"session.execution.interrupted",
	"session.tool.input.started",
	"session.tool.success",
	"session.tool.failed",
	"permission.asked",
	"permission.replied",
];

export default
{
	id: "pipeline",
	async setup(ctx: any)
	{
		const registration = await ctx.rpc.register(PipelineRpc,
		{
			snapshot:	async () => ({ pipelines: listPipelines(), permissions: engine.permissions() }),
			clear:		async (input: { sessionID: string; name: string }) =>
			{
				let removed = 0;
				const initial = listPipelines();
				const keptIds: string[] = [];
				for (const item of initial)
				{
					if (item.sessionID !== input.sessionID || item.name !== input.name)
						keptIds.push(item.id);
					else if (hasRunningNode(item))
						throw new Error("Pipeline en cours : utiliser /flow-stop avant suppression");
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
				engine.publish();
				return { removed };
			},
			stop:				async (input: { sessionID: string }) => ({ stopped: await engine.stop(input.sessionID) }),
			permissionReply:	async (input: { requestID: string; decision: string }) =>
			{
				await engine.reply(input.requestID, input.decision);
				return {};
			},
			gateValidate:		async (input: { agentId: string; round: number }) =>
			{
				engine.validate(input.agentId, input.round);
				return {};
			},
		});

		const engine = createEngine(ctx, (name, data) => registration.events.emit(name, data));

		const permissionHook = await ctx.permission.hook("evaluate", async (event: any) =>
		{
			if (event.action !== "edit" && event.action !== "shell")
				return;
			try
			{
				const denial = await engine.writeDenial(event.sessionID, event.action, event.resources);
				if (denial === null)
					return;
				event.effect = "deny";
				event.message = denial;
			}
			catch (err)
			{
				event.effect = "deny";
				event.message = `Vérification des fichiers modifiables impossible : ${errorMessage(err)}`;
			}
		});

		async function rootSession(sessionID: string): Promise<string>
		{
			if (isNodeSession(sessionID))
				throw new Error("Une session de nœud ne peut pas utiliser les pipelines");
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
					engine.publish();
					return { content: JSON.stringify(created, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"pipeline_get",
				description:	"Renvoie en texte la pipeline désignée par son identifiant : état puis une ligne par nœud",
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
					const found = getPipeline(await rootSession(context.sessionID), input.id);
					const names = new Map<string, string>();
					for (const item of found.nodes)
						names.set(item.id, item.name);
					const lines = [`${found.name}  ${found.state}`];
					for (const item of found.nodes)
					{
						let line = `${item.name}  ${item.agentType}  ${item.status}`;
						if (item.deps.length > 0)
						{
							const parents: string[] = [];
							for (const dep of item.deps)
								parents.push(names.get(dep) ?? dep);
							line += `  deps: ${parents.join(",")}`;
						}
						if (item.error !== null)
							line += `  ${item.error}`;
						if (item.attempts > 1)
							line += `  tentative ${item.attempts}`;
						lines.push(line);
					}
					return { content: lines.join("\n") };
				},
			});
			editor.add(
			{
				name:			"pipeline_list",
				description:	"Renvoie en texte les pipelines de la session courante : nom, état, nœuds terminés sur total",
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
					const lines: string[] = [];
					for (const found of listPipelines())
					{
						if (found.sessionID !== sessionID)
							continue;
						let done = 0;
						for (const item of found.nodes)
						{
							if (item.status === "done")
								done += 1;
						}
						lines.push(`${found.name}  ${found.state}  ${done}/${found.nodes.length}`);
					}
					if (lines.length === 0)
						return { content: "Aucune pipeline" };
					return { content: lines.join("\n") };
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
					engine.publish();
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
					engine.publish();
					return { content: `Pipeline supprimée : ${input.id}` };
				},
			});
			editor.add(
			{
				name:			"pipeline_run",
				description:	"Lance l'exécution de la pipeline : chaque nœud démarre quand ses parents sont terminés",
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
					const started = await engine.run(await rootSession(context.sessionID), input.id);
					return { content: JSON.stringify(started, null, "\t") };
				},
			});
			editor.add(
			{
				name:			"node_create",
				description:	"Crée un nœud dans une pipeline et le renvoie en JSON ; prompt est le message envoyé à l'agent au lancement du nœud ; le moteur place avant le prompt les sorties des parents, et après lui la consigne de format ; sans parent, le nœud est accroché à l'entrée de la pipeline ; parents choisis parmi les nœuds de la même pipeline, désignés par id ou nom",
				input:
				{
					type:					"object",
					properties:
					{
						pipelineId:	{ type: "string" },
						name:		{ type: "string" },
						agentType:	{ type: "string" },
						prompt:		{ type: "string" },
						files:		{ type: "array", items: { type: "string" }, description: "Chemins exacts que l'agent peut modifier ; liste vide : aucune écriture possible" },
						deps:		{ type: "array", items: { type: "string" }, description: "Parents : id ou nom" },
						gate:		{ type: "boolean" },
						silent:		{ type: "boolean", description: "true si l'agent n'a pas à rédiger de réponse : ni blocs de sortie ni pause" },
					},
					required:				["pipelineId", "name", "agentType", "prompt"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const sessionID = await rootSession(context.sessionID);
					await validateAgent(ctx, input.agentType);
					const created = createNode(sessionID, input.pipelineId, input.name, input.agentType, input.prompt, input.files ?? [], input.deps ?? [], input.gate ?? false, input.silent ?? false);
					engine.publish();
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
				name:			"node_read",
				description:	"Renvoie en texte le statut et la dernière réponse de l'agent du nœud désigné par id ou nom",
				input:
				{
					type:					"object",
					properties:
					{
						id:	{ type: "string", description: "id ou nom du nœud" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const found = resolveNode(await rootSession(context.sessionID), input.id);
					if (found.agentId === null)
						throw new Error("Nœud non lancé");
					const lines = [`${found.name}  ${found.status}`];
					if (found.error !== null)
						lines.push(found.error);
					lines.push(await engine.read(found.agentId));
					return { content: lines.join("\n") };
				},
			});
			editor.add(
			{
				name:			"node_retry",
				description:	"Relance un nœud en échec dans une nouvelle session : prompt d'origine + suggestion + rappel de l'erreur ; l'ancienne session est interrompue et gardée ; refusé après /flow-stop, interruption par l'utilisateur ou permission refusée",
				input:
				{
					type:					"object",
					properties:
					{
						id:			{ type: "string" },
						suggestion:	{ type: "string" },
					},
					required:				["id", "suggestion"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					const found = await engine.retry(await rootSession(context.sessionID), input.id, input.suggestion);
					return { content: `Nœud relancé : ${found.name}  tentative ${found.attempts}` };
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
				description:	"Modifie un nœud et le renvoie en JSON ; parents choisis parmi les nœuds de la même pipeline, désignés par id ou nom ; gate ne peut qu'être activé",
				input:
				{
					type:					"object",
					properties:
					{
						id:			{ type: "string" },
						name:		{ type: "string" },
						agentType:	{ type: "string" },
						prompt:		{ type: "string" },
						files:		{ type: "array", items: { type: "string" }, description: "Chemins exacts que l'agent peut modifier ; liste vide : aucune écriture possible" },
						deps:		{ type: "array", items: { type: "string" }, description: "Parents : id ou nom" },
						status:		{ type: "string", enum: NODE_STATUSES },
						gate:		{ type: "boolean" },
						silent:		{ type: "boolean" },
					},
					required:				["id"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					if (input.name === undefined && input.agentType === undefined && input.prompt === undefined && input.files === undefined && input.deps === undefined && input.status === undefined && input.gate === undefined && input.silent === undefined)
						throw new Error("Indiquer au moins un champ à modifier");
					const sessionID = await rootSession(context.sessionID);
					if (input.agentType !== undefined)
						await validateAgent(ctx, input.agentType);
					const updated = updateNode(sessionID, input.id,
					{
						name:		input.name,
						agentType:	input.agentType,
						prompt:		input.prompt,
						files:		input.files,
						deps:		input.deps,
						status:		input.status,
						gate:		input.gate,
						silent:		input.silent,
					});
					engine.publish();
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
					engine.publish();
					return { content: `Nœud supprimé : ${input.id}` };
				},
			});
			editor.add(
			{
				name:			"node_ask",
				description:	"Réservé à un agent de nœud : demande à un autre nœud de la pipeline (parent ou pair) l'ajout d'un fichier modifiable (avec path), ou pose une question sur son travail (sans path) ; 5 échanges par sujet",
				input:
				{
					type:					"object",
					properties:
					{
						path:	{ type: "string", description: "Fichier à ajouter ; absent : simple question" },
						reason:	{ type: "string", description: "Justification" },
						to:		{ type: "string", description: "Nœud : id ou nom" },
					},
					required:				["reason"],
					additionalProperties:	false,
				},
				options:		OPTIONS,
				execute:		async (input: any, context: any) =>
				{
					return { content: await engine.consult(context.sessionID, input) };
				},
			});
		});

		async function watchTurns(signal: AbortSignal): Promise<void>
		{
			let delay = RESUBSCRIBE_DELAY_MS;
			for (;;)
			{
				if (signal.aborted)
					return;
				let iterator: any = null;
				try
				{
					iterator = ctx.event.subscribe({ types: SUBSCRIBED_EVENTS, signal })[Symbol.asyncIterator]();
					let step = iterator.next();
					void engine.reconcile().catch((err) =>
					{
						console.error(`Réconciliation impossible : ${errorMessage(err)}`);
					});
					for (;; step = iterator.next())
					{
						const result = await step;
						if (result.done)
							break;
						delay = RESUBSCRIBE_DELAY_MS;
						const event = result.value;
						try
						{
							if (event.type !== "session.inbox.enqueued")
							{
								await engine.handle(event);
								continue;
							}
							const data = event.data;
							if (data.item?.type === "user" && tickTurn(data.sessionID))
								engine.publish();
						}
						catch (err)
						{
							console.error(`Traitement d'un événement de session impossible : ${errorMessage(err)}`);
						}
					}
					if (signal.aborted)
						return;
					console.error(`Flux d'événements de session terminé, réabonnement dans ${delay} ms`);
				}
				catch (err)
				{
					if (signal.aborted)
						return;
					console.error(`Flux d'événements de session en erreur, réabonnement dans ${delay} ms : ${errorMessage(err)}`);
				}
				finally
				{
					try
					{
						await iterator?.return?.();
					}
					catch (err)
					{
						console.error(`Fermeture du flux d'événements de session impossible : ${errorMessage(err)}`);
					}
				}
				await new Promise((resolve) => setTimeout(resolve, delay));
				delay = Math.min(delay * 2, MAX_RESUBSCRIBE_DELAY_MS);
			}
		}

		const controller = new AbortController();
		void watchTurns(controller.signal);
		return () =>
		{
			controller.abort();
			void permissionHook.dispose().catch((err: unknown) =>
			{
				console.error(`Libération du hook de permission impossible : ${errorMessage(err)}`);
			});
			engine.dispose();
		};
	},
};

