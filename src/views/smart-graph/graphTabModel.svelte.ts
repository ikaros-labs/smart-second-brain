import type { SmartGraphSettings } from "../../types/graph";
import { getData } from "../../stores/dataStore.svelte";
import { type GraphTabSettings, mergeTabSettings } from "./graphTabState";

/**
 * The live state of one graph tab, shared between its Obsidian view (which
 * persists it through `getState`/`setState`) and the Svelte component (which
 * renders and edits it).
 *
 * The component never writes the global `smartGraphSettings` for the graph it
 * shows; it calls {@link update}, which changes this tab only and tells the
 * view to have the workspace saved. The global copy becomes the template for
 * the next new graph (see `SmartGraphView.onTabSettingsChanged`).
 */
export class GraphTabModel {
	/** This tab's own settings (no global keys). */
	tabSettings: GraphTabSettings = $state() as GraphTabSettings;
	/**
	 * Bumped whenever the settings are replaced from outside (a workspace
	 * restore, opening a saved graph), so the component can rebuild.
	 */
	generation = $state(0);

	/** Called after every user change, so the view can persist it. */
	onChange: (() => void) | null = null;

	constructor(settings: GraphTabSettings) {
		this.tabSettings = settings;
	}

	/** Full settings for rendering: this tab's, plus the global keys. */
	get settings(): SmartGraphSettings {
		return mergeTabSettings(this.tabSettings, getData().smartGraphSettings);
	}

	/** Apply a change made in this tab. Global keys in `patch` are ignored here. */
	update(patch: Partial<SmartGraphSettings>): void {
		const { graphChatModel: _model, autoLabelClusters: _auto, ...own } = patch;
		this.tabSettings = { ...this.tabSettings, ...own };
		this.onChange?.();
	}

	/** Replace the settings wholesale (workspace restore, saved graph). */
	replace(settings: GraphTabSettings): void {
		this.tabSettings = settings;
		this.generation++;
	}
}
