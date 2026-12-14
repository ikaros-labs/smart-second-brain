import type { SmartGraphSettings } from "../../types/graph";
import { getData } from "../../stores/dataStore.svelte";
import { type GraphTabSettings, mergeTabSettings } from "./graphTabState";
import { type GraphLayoutSnapshot, type SavedGraph, findSavedGraph, hasUnsavedChanges } from "./savedGraphs";

/**
 * The live state of one graph tab, shared between its Obsidian view (which
 * persists it through `getState`/`setState`) and the Svelte component (which
 * renders and edits it).
 *
 * The component never writes the global `smartGraphSettings` for the graph it
 * shows; it calls {@link update}, which changes this tab only and tells the
 * view to have the workspace saved.
 */
export class GraphTabModel {
	/** This tab's own settings (no global keys). */
	tabSettings: GraphTabSettings = $state() as GraphTabSettings;
	/**
	 * Bumped whenever the settings are replaced from outside (a workspace
	 * restore, opening a saved graph), so the component can rebuild.
	 */
	generation = $state(0);
	/** The saved graph this tab shows, if it was opened from or saved as one. */
	savedGraphId: string | null = $state(null);

	/**
	 * A saved layout waiting for the canvas: set when a saved graph is opened,
	 * taken once by the next full graph setup.
	 */
	private pendingLayout: GraphLayoutSnapshot | null = null;

	/** Called after every user change, so the view can persist it. */
	onChange: (() => void) | null = null;
	/** Reads the canvas's current layout; registered by the component. */
	layoutProvider: (() => GraphLayoutSnapshot | null) | null = null;

	constructor(settings: GraphTabSettings) {
		this.tabSettings = settings;
	}

	/** Full settings for rendering: this tab's, plus the global keys. */
	get settings(): SmartGraphSettings {
		return mergeTabSettings(this.tabSettings, getData().smartGraphSettings);
	}

	/** The saved graph behind this tab, while it still exists. */
	get savedGraph(): SavedGraph | undefined {
		return findSavedGraph(getData().savedGraphs, this.savedGraphId);
	}

	/** Whether this tab's settings differ from its saved graph's. */
	get isDirty(): boolean {
		return hasUnsavedChanges(this.savedGraph, this.tabSettings);
	}

	/** Apply a change made in this tab. Global keys in `patch` are ignored here. */
	update(patch: Partial<SmartGraphSettings>): void {
		const { graphChatModel: _model, autoLabelClusters: _auto, ...own } = patch;
		this.tabSettings = { ...this.tabSettings, ...own };
		this.onChange?.();
	}

	/** Replace the settings wholesale (workspace restore, saved graph). */
	replace(settings: GraphTabSettings, layout: GraphLayoutSnapshot | null = null): void {
		this.tabSettings = settings;
		this.pendingLayout = layout;
		this.generation++;
	}

	/** Hand the pending saved layout to the canvas, once. */
	takePendingLayout(): GraphLayoutSnapshot | null {
		const layout = this.pendingLayout;
		this.pendingLayout = null;
		return layout;
	}
}
