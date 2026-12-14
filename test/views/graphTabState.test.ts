import { WorkspaceLeaf } from "obsidian";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type SecondBrainPlugin from "../../src/main";
import { DEFAULT_SMART_GRAPH_SETTINGS, type SmartGraphSettings } from "../../src/types/graph";

const store = vi.hoisted(() => ({ smartGraphSettings: undefined as unknown }));
vi.mock("../../src/stores/dataStore.svelte", () => ({ getData: () => store }));

import { SmartGraphView } from "../../src/views/smart-graph/SmartGraphView";
import {
	decodeGraphViewState,
	encodeGraphViewState,
	extractTabSettings,
	mergeTabSettings,
	tabSettingsSignature,
} from "../../src/views/smart-graph/graphTabState";

const globalSettings = (patch: Partial<SmartGraphSettings> = {}): SmartGraphSettings => ({
	...DEFAULT_SMART_GRAPH_SETTINGS,
	graphChatModel: { provider: "ollama", model: "qwen3", modelConfig: {} } as SmartGraphSettings["graphChatModel"],
	autoLabelClusters: true,
	...patch,
});

const newView = () => new SmartGraphView(new WorkspaceLeaf(), { pluginData: store } as unknown as SecondBrainPlugin);

describe("graph tab state", () => {
	beforeEach(() => {
		store.smartGraphSettings = globalSettings();
	});

	it("round-trips a tab's settings through getState and setState", async () => {
		const a = newView();
		a.model.update({
			leidenResolution: 3.1,
			showTags: true,
			scope: { includeFolders: ["thoughts"], includeTags: [], excludeFolders: [], excludeTags: [] },
		});
		const state = JSON.parse(JSON.stringify(a.getState()));

		const b = newView();
		await b.setState(state, { history: false });
		expect(b.model.tabSettings.leidenResolution).toBe(3.1);
		expect(b.model.tabSettings.showTags).toBe(true);
		expect(b.model.tabSettings.scope.includeFolders).toEqual(["thoughts"]);
	});

	it("loads the global settings when the leaf has no state (first open after the upgrade)", async () => {
		store.smartGraphSettings = globalSettings({
			leidenResolution: 2.2,
			scope: { includeFolders: [], includeTags: [], excludeFolders: ["4. Archives"], excludeTags: [] },
		});
		const view = newView();
		await view.setState({}, { history: false });
		expect(view.model.tabSettings.leidenResolution).toBe(2.2);
		expect(view.model.tabSettings.scope.excludeFolders).toEqual(["4. Archives"]);
	});

	it("keeps two tabs independent and writes the last change back as the default", () => {
		const a = newView();
		const b = newView();
		a.model.update({ leidenResolution: 4 });
		b.model.update({ leidenResolution: 0.5 });
		expect(a.model.tabSettings.leidenResolution).toBe(4);
		expect(b.model.tabSettings.leidenResolution).toBe(0.5);
		expect((store.smartGraphSettings as SmartGraphSettings).leidenResolution).toBe(0.5);
	});

	it("never stores the global keys per tab, and reads them from the global copy", () => {
		const tab = extractTabSettings(globalSettings());
		expect("graphChatModel" in tab).toBe(false);
		expect("autoLabelClusters" in tab).toBe(false);
		const merged = mergeTabSettings(tab, globalSettings({ autoLabelClusters: false }));
		expect(merged.autoLabelClusters).toBe(false);
		expect(merged.graphChatModel?.model).toBe("qwen3");
	});

	it("fills settings added after a tab was saved with their defaults", () => {
		const { settings } = decodeGraphViewState(
			{ version: 1, settings: { leidenResolution: 5 } },
			DEFAULT_SMART_GRAPH_SETTINGS,
		);
		expect(settings.leidenResolution).toBe(5);
		expect(settings.showTopics).toBe(DEFAULT_SMART_GRAPH_SETTINGS.showTopics);
		expect(settings.scope.includeFolders).toEqual([]);
	});

	it("ignores junk state", () => {
		for (const raw of [null, "x", 3, { settings: "nope" }]) {
			const { settings, savedGraphId } = decodeGraphViewState(raw, DEFAULT_SMART_GRAPH_SETTINGS);
			expect(settings.leidenResolution).toBe(DEFAULT_SMART_GRAPH_SETTINGS.leidenResolution);
			expect(savedGraphId).toBeNull();
		}
	});

	it("encodes a copy, so later edits never alias the stored state", () => {
		const tab = extractTabSettings(globalSettings());
		const state = encodeGraphViewState(tab, null);
		tab.scope.excludeFolders.push("later");
		expect(state.settings.scope.excludeFolders).toEqual([]);
	});

	it("compares settings by value, not key order", () => {
		const tab = extractTabSettings(globalSettings());
		const reordered = Object.fromEntries(Object.entries(tab).reverse()) as typeof tab;
		expect(tabSettingsSignature(reordered)).toBe(tabSettingsSignature(tab));
		expect(tabSettingsSignature({ ...tab, showTags: !tab.showTags })).not.toBe(tabSettingsSignature(tab));
	});
});
