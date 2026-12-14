/**
 * Saved-graph actions shared by the commands, the graph toolbar's menu and the
 * tab's pane menu: save, save as, open, rename, delete.
 */

import { type App, Menu, Notice, TFile, type WorkspaceLeaf } from "obsidian";
import { t } from "../../i18n";
import { getData } from "../../stores/dataStore.svelte";
import { ConfirmModal } from "../../components/modal/ConfirmModal";
import { promptText } from "../../components/modal/PromptModal";
import { SavedGraphSuggestModal } from "../../components/modal/SavedGraphSuggestModal";
import { encodeGraphViewState } from "./graphTabState";
import type { GraphTabModel } from "./graphTabModel.svelte";
import {
	type SavedGraph,
	decodePositions,
	deleteSavedGraph,
	encodePositions,
	newSavedGraphId,
	renameSavedGraph,
	upsertSavedGraph,
} from "./savedGraphs";
import { VIEW_TYPE_SMART_GRAPH } from "./viewType";

/** What the actions need from a graph view (kept structural to avoid importing the view). */
export interface SavedGraphHost {
	readonly model: GraphTabModel;
	/** Refresh the tab title and have the workspace saved. */
	savedGraphChanged(): void;
}

function graphHosts(app: App): Array<{ leaf: WorkspaceLeaf; host: SavedGraphHost }> {
	return app.workspace
		.getLeavesOfType(VIEW_TYPE_SMART_GRAPH)
		.map((leaf) => ({ leaf, host: leaf.view as unknown as SavedGraphHost }))
		.filter(({ host }) => host.model !== undefined);
}

function nameTaken(name: string, exceptId: string | null): boolean {
	const lower = name.trim().toLocaleLowerCase();
	return getData().savedGraphs.graphs.some((g) => g.id !== exceptId && g.name.toLocaleLowerCase() === lower);
}

/** Build a snapshot of a tab under `id`/`name`. */
function snapshotOf(host: SavedGraphHost, id: string, name: string): SavedGraph {
	const layout = host.model.layoutProvider?.() ?? null;
	return {
		id,
		name,
		// A JSON copy: the settings are a `$state` proxy, and plain data is what gets stored.
		settings: JSON.parse(JSON.stringify(host.model.tabSettings)),
		camera: layout?.camera ?? null,
		positions: encodePositions(layout?.positions ?? []),
		savedAt: Date.now(),
	};
}

/** "Save": overwrite this tab's saved graph, or ask for a name if it has none. */
export async function saveGraph(app: App, host: SavedGraphHost): Promise<void> {
	const saved = host.model.savedGraph;
	if (!saved) {
		await saveGraphAs(app, host);
		return;
	}
	getData().savedGraphs = upsertSavedGraph(getData().savedGraphs, snapshotOf(host, saved.id, saved.name));
	host.savedGraphChanged();
	new Notice(t("graph.saved.saved_notice", { name: saved.name }));
}

/** "Save as…": store this tab under a new name; the tab then shows that saved graph. */
export async function saveGraphAs(app: App, host: SavedGraphHost): Promise<void> {
	const current = host.model.savedGraph;
	const suggested = current ? t("graph.saved.copy_name", { name: current.name }) : "";
	const name = await promptText(app, t("graph.saved.save_as_title"), suggested, t("graph.saved.save"));
	if (!name) return;
	if (nameTaken(name, null)) {
		new Notice(t("graph.saved.name_taken", { name }));
		return;
	}
	const data = getData().savedGraphs;
	const id = newSavedGraphId(data);
	getData().savedGraphs = upsertSavedGraph(data, snapshotOf(host, id, name));
	host.model.savedGraphId = id;
	host.savedGraphChanged();
	new Notice(t("graph.saved.saved_notice", { name }));
}

/** The layout a saved graph restores, with notes deleted since the save dropped. */
export function savedLayout(app: App, graph: SavedGraph) {
	const exists = (id: string) => id.startsWith("tag:") || app.vault.getAbstractFileByPath(id) instanceof TFile;
	return { positions: decodePositions(graph.positions, exists), camera: graph.camera };
}

/** Open a saved graph in a new tab, or focus the tab already showing it. */
export async function openSavedGraph(app: App, graph: SavedGraph): Promise<void> {
	const open = graphHosts(app).find(({ host }) => host.model.savedGraphId === graph.id);
	if (open) {
		await app.workspace.revealLeaf(open.leaf);
		app.workspace.setActiveLeaf(open.leaf, { focus: true });
		return;
	}
	const leaf = app.workspace.getLeaf("tab");
	await leaf.setViewState({
		type: VIEW_TYPE_SMART_GRAPH,
		active: true,
		state: { ...encodeGraphViewState(graph.settings, graph.id) },
	});
	await app.workspace.revealLeaf(leaf);
}

async function renameGraph(app: App, graph: SavedGraph): Promise<void> {
	const name = await promptText(app, t("graph.saved.rename_title"), graph.name, t("graph.saved.rename"));
	if (!name || name === graph.name) return;
	if (nameTaken(name, graph.id)) {
		new Notice(t("graph.saved.name_taken", { name }));
		return;
	}
	getData().savedGraphs = renameSavedGraph(getData().savedGraphs, graph.id, name);
	for (const { host } of graphHosts(app)) if (host.model.savedGraphId === graph.id) host.savedGraphChanged();
}

async function deleteGraph(app: App, graph: SavedGraph): Promise<void> {
	const modal = new ConfirmModal(
		app,
		t("graph.saved.delete_title"),
		t("graph.saved.delete_message", { name: graph.name }),
	);
	modal.open();
	const { confirmed } = await modal.promise;
	if (!confirmed) return;
	getData().savedGraphs = deleteSavedGraph(getData().savedGraphs, graph.id);
	// Open tabs keep showing the graph, now as an unsaved one.
	for (const { host } of graphHosts(app)) {
		if (host.model.savedGraphId === graph.id) {
			host.model.savedGraphId = null;
			host.savedGraphChanged();
		}
	}
}

/** "Open saved graph": the picker, with rename and delete on each row. */
export function openSavedGraphPicker(app: App): void {
	new SavedGraphSuggestModal(app, getData().savedGraphs.graphs, {
		onOpen: (graph) => void openSavedGraph(app, graph),
		onRename: (graph) => void renameGraph(app, graph),
		onDelete: (graph) => void deleteGraph(app, graph),
	}).open();
}

/**
 * The saved-graph entries for a menu (toolbar button, tab pane menu). Adds to
 * `menu` and returns it.
 */
export function addSavedGraphMenuItems(app: App, menu: Menu, host: SavedGraphHost, openNewGraph: () => void): Menu {
	const saved = host.model.savedGraph;
	if (saved) {
		menu.addItem((item) =>
			item
				.setTitle(t("graph.saved.save_named", { name: saved.name }))
				.setIcon("save")
				.setDisabled(!host.model.isDirty)
				.onClick(() => void saveGraph(app, host)),
		);
	}
	menu.addItem((item) =>
		item
			.setTitle(t("graph.saved.save_as"))
			.setIcon("bookmark-plus")
			.onClick(() => void saveGraphAs(app, host)),
	);
	menu.addItem((item) =>
		item
			.setTitle(t("graph.saved.open"))
			.setIcon("folder-open")
			.setDisabled(getData().savedGraphs.graphs.length === 0)
			.onClick(() => openSavedGraphPicker(app)),
	);
	menu.addItem((item) =>
		item.setTitle(t("plugin.commands.open_new_smart_graph")).setIcon("plus").onClick(openNewGraph),
	);
	return menu;
}
