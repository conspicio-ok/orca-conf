import { createSignal, For, onCleanup, Show } from "solid-js";
import type { JSX } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";

const HEIGHT_RATIO =	0.6;
const DIALOG_SIZE =		"large";
const KEY_GUARD_MS =	800;
const REOPEN_DELAY_MS =	150;

export interface choiceOption
{
	title:	string;
	value:	string;
}

export interface textParams
{
	title:	string;
	text:	string;
}

export interface choiceParams
{
	title:		string;
	message?:	string;
	options:	choiceOption[];
	required?:	boolean;
	dismissed?:	() => boolean;
}

export interface confirmParams
{
	title:		string;
	message?:	string;
}

export interface inputParams
{
	title:			string;
	message?:		string;
	placeholder?:	string;
	required?:		boolean;
}

interface FrameProps
{
	keymap?:	any;
	title:		string;
	message?:	string;
	hint:		string;
	muted:		any;
	scroll?:	boolean;
	pageOnly?:	boolean;
	children?:	JSX.Element;
}

interface ChoiceListProps
{
	keymap:		any;
	options:	choiceOption[];
	rest:		any;
	locked:		any;
	selected:	any;
	onSelect:	(value: string) => void;
	onCancel:	() => void;
}

interface InputFieldProps
{
	keymap:			any;
	placeholder:	string;
	onSubmit:		(value: string) => void;
	onCancel:		() => void;
}

function delay(ms: number): Promise<void>
{
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function createGuard(): () => boolean
{
	const [armed, setArmed] = createSignal(false);
	const timer = setTimeout(() => setArmed(true), KEY_GUARD_MS);
	onCleanup(() => clearTimeout(timer));
	return armed;
}

function Frame(props: FrameProps)
{
	const dimensions = useTerminalDimensions();
	const page = () => Math.floor(dimensions().height * HEIGHT_RATIO);
	let scroller: any;
	if (props.scroll === true)
	{
		const commands: any[] = [];
		if (props.pageOnly !== true)
		{
			commands.push({ bind: "up,k", title: "Défiler vers le haut", group: "Dialogue", run: () => scroller?.scrollBy(-1) });
			commands.push({ bind: "down,j", title: "Défiler vers le bas", group: "Dialogue", run: () => scroller?.scrollBy(1) });
		}
		commands.push({ bind: "pageup", title: "Page précédente", group: "Dialogue", run: () => scroller?.scrollBy(-page()) });
		commands.push({ bind: "pagedown", title: "Page suivante", group: "Dialogue", run: () => scroller?.scrollBy(page()) });
		props.keymap.layer(() => (
		{
			mode:		"modal",
			commands,
		}));
	}
	return (
		<box paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1} flexDirection="column">
			<text fg={props.muted}>{props.title}</text>
			<Show when={props.message !== undefined && props.scroll === true}>
				<scrollbox ref={(element: any) => { scroller = element; }} maxHeight={page()}>
					<text wrapMode="word">{props.message}</text>
				</scrollbox>
			</Show>
			<Show when={props.message !== undefined && props.scroll !== true}>
				<box maxHeight={Math.floor(dimensions().height * HEIGHT_RATIO)} overflow="hidden">
					<text wrapMode="word">{props.message}</text>
				</box>
			</Show>
			{props.children}
			<text fg={props.muted}>{props.hint}</text>
		</box>
	);
}

function ChoiceList(props: ChoiceListProps)
{
	const [index, setIndex] = createSignal(0);
	const armed = createGuard();
	onCleanup(() => props.onCancel());
	const guarded = (action: () => void) => () =>
	{
		if (armed())
			action();
	};
	props.keymap.layer(() => (
	{
		mode:		"modal",
		commands:
		[
			{ bind: "up,k", title: "Choix précédent", group: "Dialogue", run: guarded(() => setIndex((index() + props.options.length - 1) % props.options.length)) },
			{ bind: "down,j", title: "Choix suivant", group: "Dialogue", run: guarded(() => setIndex((index() + 1) % props.options.length)) },
			{ bind: "return", title: "Valider le choix", group: "Dialogue", run: guarded(() => props.onSelect(props.options[index()].value)) },
			{ bind: "escape", title: "Annuler le choix", group: "Dialogue", run: guarded(() => props.onCancel()) },
		],
	}));
	return (
		<box flexDirection="column" paddingTop={1}>
			<For each={props.options}>
				{(option, position) => (
					<box backgroundColor={position() === index() ? (armed() ? props.selected : props.locked) : props.rest} paddingLeft={1}>
						<text>{option.title}</text>
					</box>
				)}
			</For>
		</box>
	);
}

function InputField(props: InputFieldProps)
{
	const armed = createGuard();
	onCleanup(() => props.onCancel());
	props.keymap.layer(() => (
	{
		mode:		"modal",
		commands:
		[
			{ bind: "escape", title: "Annuler la saisie", group: "Dialogue", run: () => { if (armed()) props.onCancel(); } },
		],
	}));
	return (
		<box paddingTop={1}>
			<input focused placeholder={props.placeholder} onSubmit={(value: string) => { if (armed()) props.onSubmit(value); }} />
		</box>
	);
}

export function createDialogs(context: any)
{
	const muted = () => context.theme.text.muted;
	const rest = () => context.theme.background.raised.base;
	const locked = () => context.theme.background.raised.high;
	const selected = () => context.theme.background.selection;

	function open(render: () => JSX.Element): void
	{
		context.ui.dialog.show(render);
		context.ui.dialog.set({ size: DIALOG_SIZE, centered: true });
	}

	function text(params: textParams): void
	{
		open(() => (
			<Frame keymap={context.keymap} title={params.title} message={params.text} hint="flèches pour défiler, esc pour fermer" muted={muted()} scroll />
		));
	}

	async function choice(params: choiceParams): Promise<string | undefined>
	{
		const scrollHint = (params.message !== undefined) ? ", pageup/pagedown pour défiler" : "";
		let hint = ((params.required === true) ? "flèches et entrée, réponse obligatoire" : "flèches et entrée, esc pour annuler") + scrollHint;
		for (;;)
		{
			const answer = await new Promise<string | undefined>((resolve) =>
			{
				open(() => (
					<Frame keymap={context.keymap} title={params.title} message={params.message} hint={hint} muted={muted()} scroll pageOnly>
						<ChoiceList keymap={context.keymap} options={params.options} rest={rest()} locked={locked()} selected={selected()} onSelect={resolve} onCancel={() => resolve(undefined)} />
					</Frame>
				));
			});
			if (params.dismissed?.() === true)
				return undefined;
			if (answer !== undefined || params.required !== true)
			{
				context.ui.dialog.clear();
				return answer;
			}
			hint = "Réponse obligatoire : choisis une option avec entrée" + scrollHint;
			context.ui.dialog.clear();
			await delay(REOPEN_DELAY_MS);
			if (params.dismissed?.() === true)
				return undefined;
		}
	}

	async function confirm(params: confirmParams): Promise<boolean | undefined>
	{
		const answer = await choice(
		{
			title:		params.title,
			message:	params.message,
			options:	[{ title: "Oui", value: "yes" }, { title: "Non", value: "no" }],
		});
		if (answer === undefined)
			return undefined;
		return answer === "yes";
	}

	async function input(params: inputParams): Promise<string | undefined>
	{
		let hint = (params.required === true) ? "entrée pour valider, réponse obligatoire" : "entrée pour valider, esc pour annuler";
		for (;;)
		{
			const answer = await new Promise<string | undefined>((resolve) =>
			{
				open(() => (
					<Frame title={params.title} message={params.message} hint={hint} muted={muted()}>
						<InputField keymap={context.keymap} placeholder={params.placeholder ?? ""} onSubmit={resolve} onCancel={() => resolve(undefined)} />
					</Frame>
				));
			});
			if ((answer !== undefined && answer !== "") || params.required !== true)
			{
				context.ui.dialog.clear();
				return answer;
			}
			hint = "Réponse obligatoire : écris un texte puis entrée";
			context.ui.dialog.clear();
			await delay(REOPEN_DELAY_MS);
		}
	}

	return { text, choice, confirm, input };
}

