import type { App, CachedMetadata, TFile } from "obsidian";
import { describe, expect, it } from "vitest";

import {
	DEFAULT_SMART_GRAPH_SETTINGS,
	EMPTY_GRAPH_SCOPE,
	type GraphScope,
	isGraphScopeActive,
	normalizeGraphScope,
	resolveSmartGraphSettings,
	type SmartGraphSettings,
} from "../../src/types/graph";
import { buildWikiGraph, type GraphFilter, isPathInFolder } from "../../src/views/smart-graph/graphDataBuilder";

const VAULT = [
	"1. Projects/plan.md",
	"1. Projects/Client A/brief.md",
	"4. Archives/old.md",
	"4. Archives/2023/q1.md",
	"thoughts/idea.md",
	"thoughts/deep/nested.md",
	"thoughts-old/stale.md",
	"inbox.md",
];

const TAGS: Record<string, string[]> = {
	"1. Projects/plan.md": ["#work"],
	"1. Projects/Client A/brief.md": ["#work/client"],
	"4. Archives/old.md": ["#work"],
	"thoughts/idea.md": ["#draft"],
	"inbox.md": ["#Draft"],
};

function createApp(files: string[] = VAULT, tags: Record<string, string[]> = TAGS): App {
	const mockFiles = files.map((path) => ({
		path,
		basename: path
			.replace(/\.[^.]+$/, "")
			.split("/")
			.pop(),
		extension: path.split(".").pop() ?? "md",
		name: path.split("/").pop(),
		constructor: { name: "TFile" },
	}));
	return {
		metadataCache: {
			resolvedLinks: {},
			getFileCache: (file: TFile): CachedMetadata | null => {
				const fileTags = tags[file.path];
				if (!fileTags) return null;
				return { tags: fileTags.map((tag) => ({ tag })) } as unknown as CachedMetadata;
			},
		},
		vault: {
			getMarkdownFiles: () => mockFiles.filter((f) => f.extension === "md"),
			getFiles: () => mockFiles,
			getAbstractFileByPath: (path: string) => mockFiles.find((f) => f.path === path) ?? null,
		},
	} as unknown as App;
}

/** The filter the view derives from a persisted scope (see SmartGraphView.getFilter). */
function filterOf(scope: Partial<GraphScope>): GraphFilter {
	const s = { ...EMPTY_GRAPH_SCOPE, ...scope };
	const orUndefined = (list: string[]) => (list.length > 0 ? list : undefined);
	return {
		folders: orUndefined(s.includeFolders),
		tags: orUndefined(s.includeTags),
		excludeFolders: orUndefined(s.excludeFolders),
		excludeTags: orUndefined(s.excludeTags),
	};
}

function scopedPaths(scope: Partial<GraphScope>, app = createApp()): string[] {
	return [...buildWikiGraph(app, filterOf(scope)).filteredPaths].sort();
}

describe("graph scope filter", () => {
	it("an empty scope gives the same notes as no filter at all", () => {
		const app = createApp();
		const unfiltered = [...buildWikiGraph(app).filteredPaths].sort();
		expect(scopedPaths({}, app)).toEqual(unfiltered);
		expect(unfiltered).toEqual([...VAULT].sort());
	});

	it("include only keeps the folder's whole subtree", () => {
		expect(scopedPaths({ includeFolders: ["thoughts"] })).toEqual(["thoughts/deep/nested.md", "thoughts/idea.md"]);
	});

	it("a folder prefix never matches a sibling folder", () => {
		expect(scopedPaths({ includeFolders: ["thoughts"] })).not.toContain("thoughts-old/stale.md");
		expect(isPathInFolder("thoughts-old/stale.md", "thoughts")).toBe(false);
		expect(isPathInFolder("thoughts/idea.md", "thoughts/")).toBe(true);
	});

	it("exclude only drops the folder and everything below it", () => {
		expect(scopedPaths({ excludeFolders: ["4. Archives"] })).toEqual(
			VAULT.filter((p) => !p.startsWith("4. Archives/")).sort(),
		);
	});

	it("handles folder names with spaces and dots, and nested folders", () => {
		expect(scopedPaths({ includeFolders: ["1. Projects/Client A"] })).toEqual(["1. Projects/Client A/brief.md"]);
		// The dot is literal, not a pattern: "4. Archives" must not match "4X Archives".
		const app = createApp([...VAULT, "4X Archives/x.md"]);
		expect(scopedPaths({ includeFolders: ["4. Archives"] }, app)).toEqual([
			"4. Archives/2023/q1.md",
			"4. Archives/old.md",
		]);
	});

	it("exclude beats include", () => {
		expect(scopedPaths({ includeFolders: ["4. Archives"], excludeFolders: ["4. Archives/2023"] })).toEqual([
			"4. Archives/old.md",
		]);
		expect(scopedPaths({ includeTags: ["#work"], excludeFolders: ["4. Archives"] })).toEqual([
			"1. Projects/Client A/brief.md",
			"1. Projects/plan.md",
		]);
		expect(scopedPaths({ includeFolders: ["thoughts"], excludeTags: ["#draft"] })).toEqual([
			"thoughts/deep/nested.md",
		]);
	});

	it("include tags match nested tags, case-insensitively", () => {
		expect(scopedPaths({ includeTags: ["#work"] })).toEqual([
			"1. Projects/Client A/brief.md",
			"1. Projects/plan.md",
			"4. Archives/old.md",
		]);
		expect(scopedPaths({ includeTags: ["#draft"] })).toEqual(["inbox.md", "thoughts/idea.md"]);
		// A nested tag does not pull in its parent.
		expect(scopedPaths({ includeTags: ["#work/client"] })).toEqual(["1. Projects/Client A/brief.md"]);
	});

	it("exclude tags drop notes carrying them", () => {
		expect(scopedPaths({ excludeTags: ["#work"] })).toEqual([
			"4. Archives/2023/q1.md",
			"inbox.md",
			"thoughts-old/stale.md",
			"thoughts/deep/nested.md",
			"thoughts/idea.md",
		]);
	});

	it("included folders and tags combine as either-or", () => {
		expect(scopedPaths({ includeFolders: ["thoughts"], includeTags: ["#work/client"] })).toEqual([
			"1. Projects/Client A/brief.md",
			"thoughts/deep/nested.md",
			"thoughts/idea.md",
		]);
	});
});

describe("persisted graph scope", () => {
	it("settings saved before scopes existed load as the whole vault", () => {
		const { scope: _scope, ...legacy } = DEFAULT_SMART_GRAPH_SETTINGS;
		const legacySettings = { ...legacy, linkDistance: 80 } as Partial<SmartGraphSettings>;

		const settings = resolveSmartGraphSettings(legacySettings);

		expect(settings.scope).toEqual(EMPTY_GRAPH_SCOPE);
		expect(isGraphScopeActive(settings.scope)).toBe(false);
		expect(settings.linkDistance).toBe(80);
		expect(scopedPaths(settings.scope)).toEqual([...VAULT].sort());
	});

	it("no stored settings at all load as the whole vault", () => {
		expect(resolveSmartGraphSettings(undefined).scope).toEqual(EMPTY_GRAPH_SCOPE);
		expect(resolveSmartGraphSettings(null).scope).toEqual(EMPTY_GRAPH_SCOPE);
	});

	it("a stored scope round-trips through JSON", () => {
		const scope: GraphScope = {
			includeFolders: ["thoughts"],
			includeTags: [],
			excludeFolders: ["4. Archives"],
			excludeTags: ["#private"],
		};
		const stored = JSON.parse(JSON.stringify({ ...DEFAULT_SMART_GRAPH_SETTINGS, scope }));
		expect(resolveSmartGraphSettings(stored).scope).toEqual(scope);
		expect(isGraphScopeActive(scope)).toBe(true);
	});

	it("keeps the valid lists of a partial or malformed scope", () => {
		expect(normalizeGraphScope({ excludeFolders: ["4. Archives", 3, ""], includeTags: "nope" })).toEqual({
			...EMPTY_GRAPH_SCOPE,
			excludeFolders: ["4. Archives"],
		});
	});
});
