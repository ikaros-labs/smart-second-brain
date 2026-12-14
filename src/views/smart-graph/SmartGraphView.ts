import { Menu, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import SmartGraphViewComponent from "../../components/graph/SmartGraphView.svelte";
import { getSessionRegistry } from "../../stores/chatStore.svelte";
import { getData } from "../../stores/dataStore.svelte";
import { t } from "../../i18n";
import { DEFAULT_SMART_GRAPH_SETTINGS } from "../../types/graph";
import type SecondBrainPlugin from "../../main";
import { SvelteItemView } from "../SvelteItemView";
import { VIEW_TYPE_SMART_GRAPH } from "./viewType";
import { type SavedGraphHost, addSavedGraphMenuItems, saveGraph, savedLayout } from "./savedGraphActions";
import { GraphTabModel } from "./graphTabModel.svelte";
import { findSavedGraph } from "./savedGraphs";
import { decodeGraphViewState, encodeGraphViewState, extractTabSettings, mergeTabSettings } from "./graphTabState";

export { VIEW_TYPE_SMART_GRAPH };

export class SmartGraphView extends SvelteItemView implements SavedGraphHost {
	// A main-area tab, like Obsidian's core graph (which also sets this). Left at
	// ItemView's default (false), Obsidian classifies the view as a sidebar
	// utility: its window-level Escape handler then yanks focus to the
	// most-recently-active navigation leaf, so pressing Escape in the graph
	// appeared to open a random note.
	navigation = true;

	/**
	 * This tab's graph settings. Starts from the global settings, which is what
	 * a leaf restored from a workspace saved before tabs had their own state
	 * gets too: `setState` arrives with nothing in it and the tab looks exactly
	 * as it did before the upgrade.
	 */
	readonly model: GraphTabModel;

	constructor(leaf: WorkspaceLeaf, plugin: SecondBrainPlugin) {
		super(leaf, plugin);
		// Read through the plugin rather than `getData()`, which throws before
		// the store exists (and in tests that construct the view bare).
		this.model = new GraphTabModel(
			extractTabSettings(plugin.pluginData?.smartGraphSettings ?? DEFAULT_SMART_GRAPH_SETTINGS),
		);
		this.model.onChange = () => this.onTabSettingsChanged();
	}

	getViewType(): string {
		return VIEW_TYPE_SMART_GRAPH;
	}

	/** The saved graph's name when the tab shows one, so tabs can be told apart. */
	getDisplayText(): string {
		return this.model.savedGraph?.name ?? t("graph.view.display_text");
	}

	getIcon(): string {
		return "git-fork";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), ...encodeGraphViewState(this.model.tabSettings, this.model.savedGraphId) };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const decoded = decodeGraphViewState(state, getData().smartGraphSettings);
		const saved = findSavedGraph(getData().savedGraphs, decoded.savedGraphId);
		// The tab's own settings win (they may hold unsaved changes); the layout
		// comes from the saved graph, so it reopens where it was, restart or not.
		// A saved graph deleted meanwhile leaves an ordinary tab.
		this.model.savedGraphId = saved ? saved.id : null;
		this.model.replace(decoded.settings, saved ? savedLayout(this.app, saved) : null);
		await super.setState(state, result);
		this.savedGraphChanged();
	}

	/**
	 * A change made in this tab: have the workspace saved (that is where the
	 * tab's settings live), and keep the global settings as "what a new graph
	 * starts from", so closing the last tab and reopening the graph shows what
	 * the user last had.
	 */
	/** The saved graph behind this tab changed (saved, renamed, deleted). */
	savedGraphChanged(): void {
		(this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
		// updateHeader refreshes the tab; the view's own header title is separate.
		(this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
		this.app.workspace.requestSaveLayout();
	}

	/** The tab's "More options" menu gets the saved-graph entries. */
	onPaneMenu(menu: Menu, source: string): void {
		addSavedGraphMenuItems(this.app, menu, this, () => void this.plugin.openNewSmartGraph());
		super.onPaneMenu(menu, source);
	}

	private onTabSettingsChanged(): void {
		// A saved graph's tab is its own thing: its changes don't become the
		// template for new graphs.
		if (this.model.savedGraph) {
			this.app.workspace.requestSaveLayout();
			return;
		}
		getData().smartGraphSettings = mergeTabSettings(this.model.tabSettings, getData().smartGraphSettings);
		this.app.workspace.requestSaveLayout();
	}

	async onOpen(): Promise<void> {
		this.mountComponent(
			SmartGraphViewComponent,
			{
				model: this.model,
				onGraphMenu: (event: MouseEvent) => {
					const menu = new Menu();
					addSavedGraphMenuItems(this.app, menu, this, () => void this.plugin.openNewSmartGraph());
					menu.showAtMouseEvent(event);
				},
				onSaveGraph: () => void saveGraph(this.app, this),
			},
			{ containerClass: "s2b-smart-graph-container", testId: "smart-graph-view" },
		);
	}

	async onClose(): Promise<void> {
		const messenger = getSessionRegistry();
		if (messenger) {
			// The graph is gone; drop the ambient selection so chats stop showing its chips.
			messenger.graphSelection = [];
			messenger.pendingGraphNotes = [];
		}
		await super.onClose();
	}
}
