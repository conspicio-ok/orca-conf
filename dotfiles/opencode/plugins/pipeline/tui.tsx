import { Plugin } from "@opencode/plugin/tui";
import { createSignal, For, Show } from "solid-js";

import { PipelineRpc } from "./rpc";
import type { pendingPermission } from "./rpc";
import { createDialogs } from "./dialogs";
import { rowsOf } from "./graph-rows";
import type { pipeline } from "./store";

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
		const alerts: { pipeline: string; node: string; error: string; }[] = [];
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

		function enqueue(list: pendingPermission[])
		{
			for (const request of list)
			{
				if (asked.has(request.id))
					continue;
				asked.add(request.id);
				queue.push(request);
			}
			void pump();
		}

		async function askPermission(request: pendingPermission)
		{
			const resources: string[] = Array.isArray(request.resources) ? request.resources : [];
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
			});
			if (decision === undefined)
			{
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
					const request = queue.shift();
					if (request !== undefined)
					{
						if (isPending(request.id))
							await askPermission(request);
						continue;
					}
					const alert = alerts.shift();
					if (alert === undefined)
						return;
					await dialogs.choice(
					{
						title:		`Nœud en alerte : ${alert.pipeline} / ${alert.node}`,
						message:	alert.error,
						options:	[{ title: "Fermer", value: "close" }],
					});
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
									message:	"Les nœuds en cours de ce chat seront interrompus et passeront en alerte (motif : arrêté). Les nœuds à faire restent à faire et aucun nouveau nœud ne sera lancé. Confirmer ?",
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

