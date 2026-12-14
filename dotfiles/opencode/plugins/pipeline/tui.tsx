import { Plugin } from "@opencode/plugin/tui";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";

import { PipelineRpc } from "./rpc";
import type { pendingPermission } from "./rpc";
import { createDialogs } from "./dialogs";
import { rowsOf } from "./graph-rows";
import type { nodeRef, pipeline } from "./store";

const MAX_HEIGHT		= 15;
const TEXT_DIM			= 2;
const UPDATED_EVENT	= "rpc.pipeline.updated";
const ALERT_EVENT		= "rpc.pipeline.alert";
const CHIP_FG			= "#e6e6e6";
const RETRY_DELAY		= 150;

export default Plugin.define(
{
	id: "pipeline.tui",
	setup(context)
	{
		const dialogs = createDialogs(context);
		const [pipelines, setPipelines] = createSignal<pipeline[]>([]);
		const [permissions, setPermissions] = createSignal<pendingPermission[]>([]);
		const asked = new Set<string>();
		const queue: pendingPermission[] = [];
		const alerts: { pipeline: string; node: string; error: string; blocked?: string[]; paused?: boolean; ownerSessionID: string; pipelineId: string; }[] = [];
		const dismissed = new Set<string>();
		let shown: { key: string | null; requestID: string | null; ownerSessionID: string; pipelineId: string; } | null = null;
		let preempted = false;
		let asking = false;
		let version = 0;

		function isPending(id: string): boolean
		{
			for (const request of permissions())
			{
				if (request.id === id)
					return true;
			}
			return false;
		}

		function currentSession(): string | undefined
		{
			const route = context.ui.router.current();
			if (route.type !== "session")
				return undefined;
			return route.sessionID;
		}

		function ancestors(sessionID: string): string[]
		{
			const chain: string[] = [];
			for (let current = context.data.session.get(sessionID)?.parentID; typeof current === "string" && current !== "" && current !== sessionID && !chain.includes(current); current = context.data.session.get(current)?.parentID)
				chain.push(current);
			return chain;
		}

		function isLinked(ownerSessionID: string, pipelineId: string): boolean
		{
			const sessionID = currentSession();
			if (sessionID === undefined)
				return false;
			if (sessionID === ownerSessionID)
				return true;
			const chain = ancestors(sessionID);
			for (const owner of pipelines())
			{
				if (owner.id !== pipelineId)
					continue;
				for (const item of owner.nodes)
				{
					if (item.agentId === sessionID)
						return true;
					if (item.agentId !== null && chain.includes(item.agentId))
						return true;
				}
			}
			return false;
		}

		function gateKey(ref: nodeRef): string
		{
			return `${ref.found.agentId}:${ref.found.gateRound}`;
		}

		function linkedGates(): nodeRef[]
		{
			const gates: nodeRef[] = [];
			for (const owner of pipelines())
			{
				if (!isLinked(owner.sessionID, owner.id))
					continue;
				for (const item of owner.nodes)
				{
					if (item.gateText !== null && item.agentId !== null)
						gates.push({ owner, found: item });
				}
			}
			return gates;
		}

		function nextGate(): nodeRef | undefined
		{
			for (const ref of linkedGates())
			{
				if (!dismissed.has(gateKey(ref)))
					return ref;
			}
			return undefined;
		}

		function preempt()
		{
			if (shown === null || preempted)
				return;
			preempted = true;
			context.ui.dialog.clear();
		}

		function enqueue(list: pendingPermission[])
		{
			let linked = false;
			for (const request of list)
			{
				if (asked.has(request.id))
					continue;
				asked.add(request.id);
				queue.push(request);
				if (isLinked(request.ownerSessionID, request.pipelineId))
					linked = true;
			}
			if (linked && shown !== null && shown.key !== null)
				preempt();
			void pump();
		}

		function takePermission(): pendingPermission | undefined
		{
			for (let i = queue.length - 1; i >= 0; i--)
			{
				if (!isPending(queue[i].id))
					queue.splice(i, 1);
			}
			for (let i = 0; i < queue.length; i++)
			{
				if (isLinked(queue[i].ownerSessionID, queue[i].pipelineId))
					return queue.splice(i, 1)[0];
			}
			return undefined;
		}

		function takeAlert()
		{
			for (let i = 0; i < alerts.length; i++)
			{
				if (isLinked(alerts[i].ownerSessionID, alerts[i].pipelineId))
					return alerts.splice(i, 1)[0];
			}
			return undefined;
		}

		async function askPermission(request: pendingPermission)
		{
			const resources: string[] = Array.isArray(request.resources) ? request.resources : [];
			preempted = false;
			shown = { key: null, requestID: request.id, ownerSessionID: request.ownerSessionID, pipelineId: request.pipelineId };
			const decision = await dialogs.choice(
			{
				required:	true,
				title:		`Permission : ${request.pipelineName} / ${request.nodeName}`,
				message:	`${request.action} : ${resources.join(", ")}`,
				options:
				[
					{ title: "Autoriser une fois", value: "once" },
					{ title: "Toujours autoriser", value: "always" },
					{ title: "Refuser", value: "reject" },
				],
				dismissed:	() => preempted,
			});
			shown = null;
			if (decision === undefined)
			{
				if (preempted)
				{
					queue.unshift(request);
					return;
				}
				asked.delete(request.id);
				setTimeout(() => enqueue([request]), RETRY_DELAY);
				return;
			}
			try
			{
				await context.client.rpc(PipelineRpc).permissionReply({ requestID: request.id, decision });
			}
			catch (err)
			{
				context.ui.toast.show({ message: (err instanceof Error) ? err.message : "Erreur Inconnue", variant: "error" });
				asked.delete(request.id);
			}
		}

		async function askGate(ref: nodeRef)
		{
			const agentId = ref.found.agentId;
			if (agentId === null)
				return;
			const key = gateKey(ref);
			preempted = false;
			shown = { key, requestID: null, ownerSessionID: ref.owner.sessionID, pipelineId: ref.owner.id };
			const decision = await dialogs.choice(
			{
				title:		`Validation : ${ref.owner.name} / ${ref.found.name}`,
				message:	ref.found.gateText ?? "",
				options:	[{ title: "Discuter", value: "discuss" }, { title: "Valider", value: "validate" }],
				dismissed:	() => preempted,
			});
			shown = null;
			if (preempted)
				return;
			dismissed.add(key);
			if (decision !== "validate")
				return;
			try
			{
				await context.client.rpc(PipelineRpc).gateValidate({ agentId, round: ref.found.gateRound });
			}
			catch (err)
			{
				context.ui.toast.show({ message: (err instanceof Error) ? err.message : "Erreur Inconnue", variant: "error" });
			}
		}

		async function pump()
		{
			for (const id of asked)
			{
				if (!isPending(id))
					asked.delete(id);
			}
			if (asking)
				return;
			asking = true;
			try
			{
				for (;;)
				{
					const request = takePermission();
					if (request !== undefined)
					{
						await askPermission(request);
						continue;
					}
					const alert = takeAlert();
					if (alert !== undefined)
					{
						preempted = false;
						shown = { key: null, requestID: null, ownerSessionID: alert.ownerSessionID, pipelineId: alert.pipelineId };
						await dialogs.choice(
						{
							title:		`${(alert.paused === true) ? "Nœud en pause" : "Nœud en alerte"} : ${alert.pipeline} / ${alert.node}`,
							message:	(alert.blocked !== undefined && alert.blocked.length > 0) ? `${alert.error}\nBranche bloquée : ${alert.blocked.join(", ")}` : alert.error,
							options:	[{ title: "Fermer", value: "close" }],
							dismissed:	() => preempted,
						});
						shown = null;
						if (preempted)
							alerts.unshift(alert);
						continue;
					}
					const gate = nextGate();
					if (gate === undefined)
						return;
					await askGate(gate);
				}
			}
			catch (err)
			{
				context.ui.toast.show({ message: (err instanceof Error) ? err.message : "Erreur Inconnue", variant: "error" });
			}
			finally
			{
				asking = false;
			}
		}

		const offUpdated = context.data.on(UPDATED_EVENT, (event: any) =>
		{
			version += 1;
			setPipelines(event.data.pipelines);
			setPermissions(event.data.permissions);
			enqueue(event.data.permissions);
		});

		const offAlert = context.data.on(ALERT_EVENT, (event: any) =>
		{
			alerts.push(event.data);
			void pump();
		});

		async function load()
		{
			const requested = ++version;
			try
			{
				const result = await context.client.rpc(PipelineRpc).snapshot({});
				if (requested === version)
				{
					setPipelines(result.pipelines);
					setPermissions(result.permissions);
					enqueue(result.permissions);
				}
			}
			catch
			{
				if (requested === version)
					setPipelines([]);
			}
		}

		const offConnected = context.data.on("server.connected", () => load());

		load();

		context.ui.slot(
		{
			append: "app",
			render()
			{
				createEffect(() =>
				{
					const sessionID = currentSession();
					if (sessionID !== undefined)
						ancestors(sessionID);
					permissions();
					const list = pipelines();
					if (shown !== null)
					{
						let stale = !isLinked(shown.ownerSessionID, shown.pipelineId) || (shown.requestID !== null && !isPending(shown.requestID));
						if (shown.key !== null)
						{
							for (const request of queue)
							{
								if (isPending(request.id) && isLinked(request.ownerSessionID, request.pipelineId))
									stale = true;
							}
							let exists = false;
							for (const owner of list)
							{
								for (const item of owner.nodes)
								{
									if (item.gateText !== null && item.agentId !== null && gateKey({ owner, found: item }) === shown.key)
										exists = true;
								}
							}
							if (!exists)
								stale = true;
						}
						if (stale)
							preempt();
					}
					untrack(() => void pump());
				});
				context.keymap.layer(() =>
				({
					mode:		"global",
					commands:
					[
						{
							id:				"flow.clear",
							title:			"Supprimer une pipeline",
							description:	"Supprime les pipelines de la session portant ce nom",
							group:			"Session",
							palette:		true,
							slash:			{ name: "flow-clear", arguments: true },
							async run(args: string | undefined)
							{
								const route = context.ui.router.current();
								if (route.type !== "session")
								{
									context.ui.toast.show({ message: "Aucune session affichée", variant: "warning" });
									return;
								}
								const sessionID = route.sessionID;
								let name = args ?? "";
								if (name === "")
									name = (await context.ui.dialog.prompt({ title: "Supprimer une pipeline", placeholder: "Nom de la pipeline" })) ?? "";
								if (name === "")
									return;
								try
								{
									const result = await context.client.rpc(PipelineRpc).clear({ sessionID, name });
									if (result.removed === 0)
									{
										context.ui.toast.show({ message: `Aucune pipeline nommée ${name}`, variant: "warning" });
										return;
									}
									context.ui.toast.show({ message: `${result.removed} pipeline(s) supprimée(s)`, variant: "success" });
								}
								catch (err)
								{
									context.ui.toast.show({ message: (err instanceof Error) ? err.message : "Erreur Inconnue", variant: "error" });
								}
							},
						},
						{
							id:			"flow.stop",
							title:		"Arrêter les pipelines",
							group:		"Session",
							palette:	true,
							slash:		{ name: "flow-stop" },
							async run()
							{
								const route = context.ui.router.current();
								if (route.type !== "session")
								{
									context.ui.toast.show({ message: "Aucune session affichée", variant: "warning" });
									return;
								}
								const sessionID = route.sessionID;
								const confirmed = await dialogs.confirm(
								{
									title:		"Arrêter les pipelines",
									message:	"Les nœuds en cours ou en pause de ce chat seront interrompus et passeront en alerte (motif : arrêté). Les nœuds à faire restent à faire et aucun nouveau nœud ne sera lancé. Confirmer ?",
								});
								if (confirmed !== true)
									return;
								try
								{
									const result = await context.client.rpc(PipelineRpc).stop({ sessionID });
									if (result.stopped === 0)
									{
										context.ui.toast.show({ message: "Aucun nœud arrêté", variant: "warning" });
										return;
									}
									context.ui.toast.show({ message: `${result.stopped} nœud(s) arrêté(s)`, variant: "success" });
								}
								catch (err)
								{
									context.ui.toast.show({ message: (err instanceof Error) ? err.message : "Erreur Inconnue", variant: "error" });
								}
							},
						},
						{
							id:			"flow.gate",
							title:		"Rouvrir les validations",
							group:		"Session",
							palette:	true,
							slash:		{ name: "flow-gate" },
							run()
							{
								const gates = linkedGates();
								if (gates.length === 0)
								{
									context.ui.toast.show({ message: "Aucune validation en attente", variant: "warning" });
									return;
								}
								for (const ref of gates)
									dismissed.delete(gateKey(ref));
								void pump();
							},
						},
					],
				}));
				return null;
			},
		});

		context.ui.slot(
		{
			append: "session.composer.top",
			render: (props: { sessionID: string }) =>
			{
				const sessionPipelines = () =>
				{
					const matching: pipeline[] = [];
					for (const item of pipelines())
					{
						if (item.sessionID === props.sessionID)
							matching.push(item);
					}
					return matching;
				};

				return (
					<Show when={sessionPipelines().length > 0}>
						<box
							backgroundColor={context.theme.background.raised.high}
							maxHeight={MAX_HEIGHT}
							marginBottom={1}
							flexShrink={0}
							overflow="hidden"
							flexDirection="column"
							paddingLeft={1}
						>
							<For each={sessionPipelines()}>
								{(item) => (
									<>
										<text fg={context.theme.text.muted} attributes={TEXT_DIM}>{item.name}</text>
										<box
											flexShrink={0}
											flexDirection="column"
											paddingLeft={2}
											paddingTop={rowsOf(item.nodes).length === 1 ? 1 : 0}
											paddingBottom={1}
										>
											<box flexDirection="column">
												<For each={rowsOf(item.nodes)}>
													{(row) => (
														<text fg={context.theme.text.muted} wrapMode="none">
															<For each={row}>
																{(part) => <span style={{ bg: part[1], fg: part[1] === undefined ? undefined : CHIP_FG }}>{part[0]}</span>}
															</For>
														</text>
													)}
												</For>
											</box>
										</box>
									</>
								)}
							</For>
						</box>
					</Show>
				);
			},
		});

		return () =>
		{
			offUpdated();
			offAlert();
			offConnected();
		};
	},
});

