/**
 * Saved graphs: named snapshots of a graph tab, stored in plugin data.
 *
 * A snapshot holds the tab's settings (scope, granularity, toggles, forces),
 * the camera and every node's position, so reopening it shows the same graph
 * where it was, without a fresh layout run. Immerse is a transient mode and is
 * never saved.
 *
 * Stored as an array of entries, never a record keyed by the user's name for
 * it: a `$state` proxy silently drops keys like "constructor" (see AGENTS.md).
 * Positions are two parallel arrays (paths, flat rounded x/y pairs) rather than
 * an object per node, which keeps a 2,000-note graph to a few tens of KB.
 */

import type { SmartGraphSettings } from "../../types/graph";
import { type GraphTabSettings, extractTabSettings, tabSettingsSignature } from "./graphTabState";

export const SAVED_GRAPHS_VERSION = 1;

export interface SavedGraphCamera {
	/** World coordinates at the centre of the view. */
	x: number;
	y: number;
	scale: number;
}

/** A graph's live layout, as the canvas reports and restores it. */
export interface GraphLayoutSnapshot {
	positions: Map<string, { x: number; y: number }>;
	camera: SavedGraphCamera | null;
}

export interface SavedGraphPositions {
	paths: string[];
	/** `[x0, y0, x1, y1, …]`, rounded to whole world units, aligned with `paths`. */
	xy: number[];
}

export interface SavedGraph {
	id: string;
	name: string;
	settings: GraphTabSettings;
	camera: SavedGraphCamera | null;
	positions: SavedGraphPositions;
	savedAt: number;
}

export interface SavedGraphsData {
	version: number;
	graphs: SavedGraph[];
}

export const EMPTY_SAVED_GRAPHS: SavedGraphsData = { version: SAVED_GRAPHS_VERSION, graphs: [] };

/** Encode node positions compactly, rounding to whole units. */
export function encodePositions(positions: Iterable<[string, { x: number; y: number }]>): SavedGraphPositions {
	const paths: string[] = [];
	const xy: number[] = [];
	for (const [path, { x, y }] of positions) {
		if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
		paths.push(path);
		xy.push(Math.round(x), Math.round(y));
	}
	return { paths, xy };
}

/**
 * Decode positions, keeping only paths that still exist. A note deleted or
 * renamed since the save simply has no stored position and is placed like any
 * new note.
 */
export function decodePositions(
	positions: SavedGraphPositions,
	exists: (path: string) => boolean,
): Map<string, { x: number; y: number }> {
	const out = new Map<string, { x: number; y: number }>();
	for (let i = 0; i < positions.paths.length; i++) {
		const path = positions.paths[i];
		const x = positions.xy[i * 2];
		const y = positions.xy[i * 2 + 1];
		if (typeof x !== "number" || typeof y !== "number") continue;
		if (!exists(path)) continue;
		out.set(path, { x, y });
	}
	return out;
}

function normalizeCamera(raw: unknown): SavedGraphCamera | null {
	if (typeof raw !== "object" || raw === null) return null;
	const { x, y, scale } = raw as Record<string, unknown>;
	if (typeof x !== "number" || typeof y !== "number" || typeof scale !== "number") return null;
	if (!Number.isFinite(x) || !Number.isFinite(y) || !(scale > 0)) return null;
	return { x, y, scale };
}

function normalizePositions(raw: unknown): SavedGraphPositions {
	if (typeof raw !== "object" || raw === null) return { paths: [], xy: [] };
	const { paths, xy } = raw as Record<string, unknown>;
	if (!Array.isArray(paths) || !Array.isArray(xy) || xy.length !== paths.length * 2) return { paths: [], xy: [] };
	if (!paths.every((p) => typeof p === "string") || !xy.every((n) => typeof n === "number")) {
		return { paths: [], xy: [] };
	}
	return { paths: [...paths], xy: [...xy] };
}

/**
 * Read `savedGraphs` from plugin data defensively. Missing (data from before
 * saved graphs existed) is an empty list; a malformed entry is dropped rather
 * than failing the whole list. Settings go through the same resolution as a
 * tab's, so a setting added later gets its default.
 */
export function normalizeSavedGraphs(raw: unknown, defaults: SmartGraphSettings): SavedGraphsData {
	if (typeof raw !== "object" || raw === null) return { version: SAVED_GRAPHS_VERSION, graphs: [] };
	const source = raw as Partial<SavedGraphsData>;
	const graphs: SavedGraph[] = [];
	const seen = new Set<string>();
	for (const entry of Array.isArray(source.graphs) ? source.graphs : []) {
		if (typeof entry !== "object" || entry === null) continue;
		const { id, name, settings, camera, positions, savedAt } = entry as Partial<SavedGraph>;
		if (typeof id !== "string" || id.length === 0 || seen.has(id)) continue;
		if (typeof name !== "string" || name.trim().length === 0) continue;
		seen.add(id);
		graphs.push({
			id,
			name,
			settings: extractTabSettings({ ...defaults, ...(typeof settings === "object" ? settings : {}) }),
			camera: normalizeCamera(camera),
			positions: normalizePositions(positions),
			savedAt: typeof savedAt === "number" ? savedAt : 0,
		});
	}
	return { version: SAVED_GRAPHS_VERSION, graphs };
}

/** A short random id, unique within the list. */
export function newSavedGraphId(existing: SavedGraphsData): string {
	const taken = new Set(existing.graphs.map((g) => g.id));
	for (;;) {
		const id = `g-${Math.random().toString(36).slice(2, 10)}`;
		if (!taken.has(id)) return id;
	}
}

/** Insert or replace a saved graph (matched by id). Returns a new list. */
export function upsertSavedGraph(data: SavedGraphsData, graph: SavedGraph): SavedGraphsData {
	const index = data.graphs.findIndex((g) => g.id === graph.id);
	const graphs = [...data.graphs];
	if (index === -1) graphs.push(graph);
	else graphs[index] = graph;
	return { version: SAVED_GRAPHS_VERSION, graphs };
}

export function renameSavedGraph(data: SavedGraphsData, id: string, name: string): SavedGraphsData {
	const trimmed = name.trim();
	if (!trimmed) return data;
	return {
		version: SAVED_GRAPHS_VERSION,
		graphs: data.graphs.map((g) => (g.id === id ? { ...g, name: trimmed } : g)),
	};
}

export function deleteSavedGraph(data: SavedGraphsData, id: string): SavedGraphsData {
	return { version: SAVED_GRAPHS_VERSION, graphs: data.graphs.filter((g) => g.id !== id) };
}

export function findSavedGraph(data: SavedGraphsData, id: string | null): SavedGraph | undefined {
	return id ? data.graphs.find((g) => g.id === id) : undefined;
}

/** Whether a tab's current settings differ from what its saved graph holds. */
export function hasUnsavedChanges(saved: SavedGraph | undefined, current: GraphTabSettings): boolean {
	if (!saved) return false;
	return tabSettingsSignature(saved.settings) !== tabSettingsSignature(current);
}
