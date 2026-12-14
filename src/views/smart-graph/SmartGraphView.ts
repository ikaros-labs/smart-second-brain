import type { ViewStateResult, WorkspaceLeaf } from "obsidian";
import SmartGraphViewComponent from "../../components/graph/SmartGraphView.svelte";
import { getSessionRegistry } from "../../stores/chatStore.svelte";
import { getData } from "../../stores/dataStore.svelte";
import { t } from "../../i18n";
import { DEFAULT_SMART_GRAPH_SETTINGS } from "../../types/graph";
import type SecondBrainPlugin from "../../main";
import { SvelteItemView } from "../SvelteItemView";
import { GraphTabModel } from "./graphTabModel.svelte";
import { decodeGraphViewState, encodeGraphViewState, extractTabSettings, mergeTabSettings } from "./graphTabState";

export const VIEW_TYPE_SMART_GRAPH = "smart-second-brain-graph";

export class SmartGraphView extends SvelteItemView {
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

	getDisplayText(): string {
		return t("graph.view.display_text");
	}

	getIcon(): string {
		return "git-fork";
	}

	getState(): Record<string, unknown> {
		return { ...super.getState(), ...encodeGraphViewState(this.model.tabSettings, null) };
	}

	async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const decoded = decodeGraphViewState(state, getData().smartGraphSettings);
		this.model.replace(decoded.settings);
		await super.setState(state, result);
	}

	/**
	 * A change made in this tab: have the workspace saved (that is where the
	 * tab's settings live), and keep the global settings as "what a new graph
	 * starts from", so closing the last tab and reopening the graph shows what
	 * the user last had.
	 */
	private onTabSettingsChanged(): void {
		getData().smartGraphSettings = mergeTabSettings(this.model.tabSettings, getData().smartGraphSettings);
		this.app.workspace.requestSaveLayout();
	}

	async onOpen(): Promise<void> {
		this.mountComponent(
			SmartGraphViewComponent,
			{ model: this.model },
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
