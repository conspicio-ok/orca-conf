import { Plugin } from "@opencode/plugin/tui";
import { createSignal, For, Show } from "solid-js";

import { PipelineRpc } from "./rpc";
import { rowsOf } from "./graph-rows";
import type { pipeline } from "./store";

const MIN_HEIGHT		= 3;
const MAX_HEIGHT		= 15;
const TEXT_DIM			= 2;
const UPDATED_EVENT	= "rpc.pipeline.updated";
const CHIP_FG			= "#e6e6e6";

export default Plugin.define(
{
	id: "pipeline.tui",
	setup(context)
	{
		const [pipelines, setPipelines] = createSignal<pipeline[]>([]);
		let version = 0;

		const offUpdated = context.data.on(UPDATED_EVENT, (event: any) =>
		{
			version += 1;
			setPipelines(event.data.pipelines);
		});

		async function load()
		{
			const requested = ++version;
			try
			{
				const result = await context.client.rpc(PipelineRpc).snapshot({});
				if (requested === version)
					setPipelines(result.pipelines);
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
											minHeight={MIN_HEIGHT}
											flexShrink={0}
											flexDirection="column"
											justifyContent="center"
											paddingLeft={2}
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
			offConnected();
		};
	},
});

