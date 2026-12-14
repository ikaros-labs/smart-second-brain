import { describe, expect, it } from "vitest";
import { DEFAULT_SMART_GRAPH_SETTINGS } from "../../src/types/graph";
import { extractTabSettings } from "../../src/views/smart-graph/graphTabState";
import {
	type SavedGraph,
	type SavedGraphsData,
	decodePositions,
	deleteSavedGraph,
	encodePositions,
	findSavedGraph,
	hasUnsavedChanges,
	newSavedGraphId,
	normalizeSavedGraphs,
	renameSavedGraph,
	upsertSavedGraph,
} from "../../src/views/smart-graph/savedGraphs";

const tab = () => extractTabSettings(DEFAULT_SMART_GRAPH_SETTINGS);

function graph(id: string, name: string, patch: Partial<SavedGraph> = {}): SavedGraph {
	return {
		id,
		name,
		settings: tab(),
		camera: { x: 10, y: -20, scale: 1.5 },
		positions: encodePositions([["a.md", { x: 1.4, y: 2.6 }]]),
		savedAt: 1,
		...patch,
	};
}

describe("saved graph positions", () => {
	it("encodes compactly with rounded coordinates and decodes them back", () => {
		const encoded = encodePositions(
			new Map([
				["thoughts/a.md", { x: 10.4, y: -3.6 }],
				["tag:#work", { x: 0.5, y: 99.49 }],
			]),
		);
		expect(encoded).toEqual({ paths: ["thoughts/a.md", "tag:#work"], xy: [10, -4, 1, 99] });
		const decoded = decodePositions(encoded, () => true);
		expect(decoded.get("thoughts/a.md")).toEqual({ x: 10, y: -4 });
		expect(decoded.get("tag:#work")).toEqual({ x: 1, y: 99 });
	});

	it("drops paths that no longer exist", () => {
		const encoded = encodePositions(
			new Map([
				["kept.md", { x: 1, y: 1 }],
				["deleted.md", { x: 2, y: 2 }],
			]),
		);
		const decoded = decodePositions(encoded, (path) => path !== "deleted.md");
		expect([...decoded.keys()]).toEqual(["kept.md"]);
	});

	it("skips non-finite coordinates", () => {
		const encoded = encodePositions(new Map([["nan.md", { x: Number.NaN, y: 1 }]]));
		expect(encoded.paths).toEqual([]);
	});

	it("survives a JSON round-trip (plugin data)", () => {
		const data = upsertSavedGraph({ version: 1, graphs: [] }, graph("g1", "Thinking"));
		const reloaded = normalizeSavedGraphs(JSON.parse(JSON.stringify(data)), DEFAULT_SMART_GRAPH_SETTINGS);
		expect(reloaded.graphs[0]).toEqual(data.graphs[0]);
	});
});

describe("saved graph list", () => {
	const base: SavedGraphsData = { version: 1, graphs: [graph("g1", "Thinking"), graph("g2", "Work")] };

	it("renames by id, trimming, and ignores an empty name", () => {
		const renamed = renameSavedGraph(base, "g1", "  Deep thinking ");
		expect(findSavedGraph(renamed, "g1")?.name).toBe("Deep thinking");
		expect(findSavedGraph(renamed, "g2")?.name).toBe("Work");
		expect(renameSavedGraph(base, "g1", "   ")).toBe(base);
	});

	it("deletes by id", () => {
		const after = deleteSavedGraph(base, "g1");
		expect(after.graphs.map((g) => g.id)).toEqual(["g2"]);
		expect(findSavedGraph(after, "g1")).toBeUndefined();
	});

	it("upserts: replaces a matching id, appends a new one", () => {
		const replaced = upsertSavedGraph(base, graph("g1", "Thinking", { savedAt: 5 }));
		expect(replaced.graphs).toHaveLength(2);
		expect(findSavedGraph(replaced, "g1")?.savedAt).toBe(5);
		expect(upsertSavedGraph(base, graph("g3", "New")).graphs).toHaveLength(3);
	});

	it("generates ids that are unique in the list", () => {
		const id = newSavedGraphId(base);
		expect(id).not.toBe("g1");
		expect(base.graphs.some((g) => g.id === id)).toBe(false);
	});

	it("tracks unsaved changes by settings value", () => {
		const saved = graph("g1", "Thinking");
		expect(hasUnsavedChanges(saved, tab())).toBe(false);
		expect(hasUnsavedChanges(saved, { ...tab(), leidenResolution: 3 })).toBe(true);
		expect(hasUnsavedChanges(undefined, tab())).toBe(false);
	});
});

describe("normalizeSavedGraphs", () => {
	it("treats a missing field (data from before saved graphs) as an empty list", () => {
		expect(normalizeSavedGraphs(undefined, DEFAULT_SMART_GRAPH_SETTINGS)).toEqual({ version: 1, graphs: [] });
		expect(normalizeSavedGraphs(null, DEFAULT_SMART_GRAPH_SETTINGS).graphs).toEqual([]);
	});

	it("drops malformed entries and duplicate ids, keeping the rest", () => {
		const raw = {
			version: 1,
			graphs: [
				graph("g1", "Thinking"),
				{ id: "g1", name: "Duplicate" },
				{ id: "", name: "No id" },
				{ id: "g3", name: "   " },
				"junk",
				{ id: "g4", name: "Partial" },
			],
		};
		const normalized = normalizeSavedGraphs(raw, DEFAULT_SMART_GRAPH_SETTINGS);
		expect(normalized.graphs.map((g) => g.id)).toEqual(["g1", "g4"]);
		const partial = findSavedGraph(normalized, "g4");
		expect(partial?.camera).toBeNull();
		expect(partial?.positions).toEqual({ paths: [], xy: [] });
		expect(partial?.settings.leidenResolution).toBe(DEFAULT_SMART_GRAPH_SETTINGS.leidenResolution);
	});

	it("fills settings added after an older save with their defaults, keeping saved values", () => {
		const raw = { version: 1, graphs: [{ id: "old", name: "Old", settings: { leidenResolution: 2.5 } }] };
		const settings = normalizeSavedGraphs(raw, DEFAULT_SMART_GRAPH_SETTINGS).graphs[0].settings;
		expect(settings.leidenResolution).toBe(2.5);
		expect(settings.scope).toEqual({ includeFolders: [], includeTags: [], excludeFolders: [], excludeTags: [] });
		expect("graphChatModel" in settings).toBe(false);
	});

	it("rejects positions whose arrays disagree in length, and a bad camera", () => {
		const raw = {
			graphs: [
				{
					id: "g",
					name: "G",
					positions: { paths: ["a.md", "b.md"], xy: [1, 2] },
					camera: { x: 1, y: 2, scale: 0 },
				},
			],
		};
		const g = normalizeSavedGraphs(raw, DEFAULT_SMART_GRAPH_SETTINGS).graphs[0];
		expect(g.positions).toEqual({ paths: [], xy: [] });
		expect(g.camera).toBeNull();
	});
});
