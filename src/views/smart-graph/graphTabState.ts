/**
 * Per-tab Smart Graph state.
 *
 * Each graph leaf owns the settings that describe *its* graph (scope,
 * granularity, link toggles, layout forces, display toggles) and hands them to
 * Obsidian through `getState`/`setState`, so the workspace persists them:
 * restored on restart, carried into split panes, popout windows and the
 * Workspaces core plugin. The global `smartGraphSettings` is the template a new
 * graph starts from.
 *
 * A few settings are not about one graph — which model names topics and
 * whether it runs automatically — and always come from the global copy.
 */

import { type SmartGraphSettings, resolveSmartGraphSettings } from "../../types/graph";

/** Settings shared by every graph tab, never stored per tab. */
export const GLOBAL_GRAPH_KEYS = ["graphChatModel", "autoLabelClusters"] as const;
type GlobalGraphKey = (typeof GLOBAL_GRAPH_KEYS)[number];

/** The part of {@link SmartGraphSettings} one tab owns. */
export type GraphTabSettings = Omit<SmartGraphSettings, GlobalGraphKey>;

/** Version of the leaf state written into the workspace. */
export const GRAPH_VIEW_STATE_VERSION = 1;

/** What a graph leaf stores in the workspace (the view's `getState`). */
export interface GraphViewState {
	version: number;
	settings: GraphTabSettings;
	/** The saved graph this tab was opened from, if any. */
	savedGraphId?: string;
}

/** Strip the global keys off a full settings object. */
export function extractTabSettings(settings: SmartGraphSettings): GraphTabSettings {
	const { graphChatModel: _model, autoLabelClusters: _auto, ...tab } = resolveSmartGraphSettings(settings);
	return tab;
}

/** A tab's settings with the global keys filled in from the plugin-wide copy. */
export function mergeTabSettings(tab: GraphTabSettings, global: SmartGraphSettings): SmartGraphSettings {
	const resolved = resolveSmartGraphSettings({ ...global, ...tab });
	for (const key of GLOBAL_GRAPH_KEYS) {
		(resolved as unknown as Record<string, unknown>)[key] = global[key];
	}
	return resolved;
}

/** Encode a tab for the workspace. A copy, so later edits never alias it. */
export function encodeGraphViewState(settings: GraphTabSettings, savedGraphId: string | null): GraphViewState {
	const state: GraphViewState = {
		version: GRAPH_VIEW_STATE_VERSION,
		settings: structuredClone(extractTabSettings(settings as SmartGraphSettings)),
	};
	if (savedGraphId) state.savedGraphId = savedGraphId;
	return state;
}

/**
 * Read a leaf's workspace state.
 *
 * A leaf saved before tabs had their own settings carries no state at all (the
 * view had no `getState`), and so does a fresh `setViewState` without one. Both
 * start from `defaults`, the global settings, which is what made the upgrade
 * invisible to a one-tab user: the existing tab opens exactly as before.
 * Stored values win over defaults key by key, so a setting added in a later
 * version gets its default instead of `undefined`.
 */
export function decodeGraphViewState(
	raw: unknown,
	defaults: SmartGraphSettings,
): { settings: GraphTabSettings; savedGraphId: string | null } {
	const source = (typeof raw === "object" && raw !== null ? raw : {}) as Partial<GraphViewState>;
	const stored =
		typeof source.settings === "object" && source.settings !== null
			? (source.settings as Partial<SmartGraphSettings>)
			: {};
	const settings = extractTabSettings(resolveSmartGraphSettings({ ...defaults, ...stored }));
	const savedGraphId =
		typeof source.savedGraphId === "string" && source.savedGraphId.length > 0 ? source.savedGraphId : null;
	return { settings, savedGraphId };
}

/**
 * Stable comparison key for a tab's settings, for "unsaved changes": two
 * settings objects with the same values in a different key order are equal.
 */
export function tabSettingsSignature(settings: GraphTabSettings): string {
	const tab = extractTabSettings(settings as SmartGraphSettings) as unknown as Record<string, unknown>;
	const sorted = Object.keys(tab)
		.sort()
		.map((key) => [key, tab[key]]);
	return JSON.stringify(sorted);
}
