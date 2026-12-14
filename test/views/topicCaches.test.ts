import { beforeEach, describe, expect, it } from "vitest";
import type { GraphEdge } from "../../src/types/graph";
import {
	decodeTopicCaches,
	encodeTopicCaches,
	clearCachedPartitions,
	enterGraphCache,
	getCachedGranularityLadder,
	getCachedPartition,
	getCachedResolution,
	getCachedSemanticEdges,
	setCachedGranularityLadder,
	setCachedPartition,
	setCachedResolution,
	setCachedSemanticEdges,
	MAX_CACHED_GRAPHS,
	resetTopicCachesForTests,
	snapshotTopicCaches,
	type TopicCacheSnapshot,
} from "../../src/views/smart-graph/topicCaches";

function sampleSnapshot(): TopicCacheSnapshot {
	const semantic: GraphEdge = { source: "a.md", target: "c.md", weight: 0.81, type: "semantic" };
	return {
		activeSignature: "full-graph-sig",
		graphs: new Map([
			[
				"full-graph-sig",
				{
					// Annotated because the two rungs below cover different node sets: without
					// it TS unifies them into `{ "c.md"?: undefined }`, which no longer
					// satisfies the Record<string, number> the cache declares.
					leiden: new Map<string, Record<string, number>>([
						["7:1:fused", { "a.md": 0, "b.md": 0, "c.md": 1 }],
						// A different rung over the same graph may cover a different
						// node set (e.g. link-only mode sees fewer edges).
						["7:0.5:wiki", { "a.md": 0, "b.md": 0 }],
					]),
					granularityLadder: [0.4, 1.0, 2.2],
					resolution: 1.0,
					lastUsed: 100,
				},
			],
			[
				"immersed-sig",
				{
					leiden: new Map([["7:1:fused", { "a.md": 0, "b.md": 1 }]]),
					granularityLadder: null,
					resolution: 2.2,
					lastUsed: 50,
				},
			],
		]),
		semanticEdges: new Map([["sig|index|123|5|0.55", { edges: [semantic], lastUsed: 100 }]]),
		topicLabels: new Map([["a b c", "Test Topic"]]),
	};
}

describe("encodeTopicCaches / decodeTopicCaches", () => {
	it("round-trips every cached graph exactly", () => {
		const original = sampleSnapshot();
		const decoded = decodeTopicCaches(encodeTopicCaches(original));
		expect(decoded).not.toBeNull();
		expect(decoded?.activeSignature).toBe(original.activeSignature);
		expect([...decoded!.graphs.keys()].sort()).toEqual([...original.graphs.keys()].sort());
		for (const [signature, entry] of original.graphs) {
			const decodedEntry = decoded?.graphs.get(signature);
			expect(decodedEntry?.granularityLadder).toEqual(entry.granularityLadder);
			expect(decodedEntry?.resolution).toBe(entry.resolution);
			expect([...decodedEntry!.leiden.keys()].sort()).toEqual([...entry.leiden.keys()].sort());
			for (const [key, partition] of entry.leiden) {
				expect(decodedEntry?.leiden.get(key)).toEqual(partition);
			}
		}
		expect([...decoded!.semanticEdges.keys()]).toEqual([...original.semanticEdges.keys()]);
		expect(decoded?.semanticEdges.get("sig|index|123|5|0.55")?.edges).toEqual(
			original.semanticEdges.get("sig|index|123|5|0.55")?.edges,
		);
		expect([...decoded!.topicLabels]).toEqual([...original.topicLabels]);
	});

	it("round-trips empty optional caches", () => {
		const original: TopicCacheSnapshot = {
			activeSignature: "sig",
			graphs: new Map([
				[
					"sig",
					{
						leiden: new Map([["7:1:fused", { "a.md": 0 }]]),
						granularityLadder: null,
						resolution: null,
						lastUsed: 1,
					},
				],
			]),
			semanticEdges: new Map(),
			topicLabels: new Map(),
		};
		const decoded = decodeTopicCaches(encodeTopicCaches(original));
		expect(decoded?.graphs.get("sig")?.granularityLadder).toBeNull();
		expect(decoded?.graphs.get("sig")?.resolution).toBeNull();
		expect(decoded?.semanticEdges.size).toBe(0);
		expect(decoded?.topicLabels.size).toBe(0);
		expect(decoded?.graphs.get("sig")?.leiden.get("7:1:fused")).toEqual({ "a.md": 0 });
	});

	it("shares one path list per graph across its partitions", () => {
		const encoded = encodeTopicCaches(sampleSnapshot());
		const fullGraph = encoded.graphs.find((graph) => graph.signature === "full-graph-sig");
		expect(fullGraph?.nodePaths.slice().sort()).toEqual(["a.md", "b.md", "c.md"]);
		// The wiki-only partition has no c.md — its slot is the -1 sentinel.
		const wikiPartition = fullGraph?.partitions["7:0.5:wiki"];
		expect(wikiPartition).toContain(-1);
		expect(wikiPartition).toHaveLength(3);
	});

	it("discards a ladder derived under different rules, keeping the rest of the entry", () => {
		// The regression: a persisted 10-rung ladder survived the switch to a
		// 7-rung derivation, because the cache is keyed by graph signature —
		// which cannot notice that the code computing the ladder changed.
		const encoded = encodeTopicCaches(sampleSnapshot());
		const stale = structuredClone(encoded);
		for (const graph of stale.graphs) graph.granularityLadderRules = "rules-from-an-older-build";

		const decoded = decodeTopicCaches(stale);
		expect(decoded).not.toBeNull();
		const entry = decoded?.graphs.get("full-graph-sig");
		expect(entry?.granularityLadder).toBeNull();
		// The expensive partitions are unaffected — only the ladder is re-derived.
		expect(entry?.leiden.get("7:1:fused")).toEqual({ "a.md": 0, "b.md": 0, "c.md": 1 });
	});

	it("rejects payloads from another schema version or malformed shapes", () => {
		const encoded = encodeTopicCaches(sampleSnapshot());
		expect(decodeTopicCaches({ ...encoded, version: 999 })).toBeNull();
		expect(decodeTopicCaches(null)).toBeNull();
		expect(decodeTopicCaches("junk")).toBeNull();
		expect(decodeTopicCaches({ ...encoded, graphs: "not-an-array" })).toBeNull();
		// A partition whose length disagrees with its graph's path list is corrupt.
		const corrupt = structuredClone(encoded);
		corrupt.graphs[0].partitions["7:1:fused"] = [0];
		expect(decodeTopicCaches(corrupt)).toBeNull();
	});
});

describe("enterGraphCache", () => {
	beforeEach(() => resetTopicCachesForTests());

	it("restores a graph's derivations when a tab returns to it", () => {
		setCachedPartition("full", "7:1:fused", { "a.md": 0, "b.md": 1 });
		setCachedGranularityLadder("full", [0.5, 1.5]);
		expect(enterGraphCache("full")).toBe(true);

		// Immerse: a different graph with nothing cached yet.
		expect(enterGraphCache("immersed", { signature: "full", resolution: 1 })).toBe(false);
		setCachedPartition("immersed", "7:1:fused", { "a.md": 0 });

		// Exit: the full graph's derivations are still there.
		expect(enterGraphCache("full", { signature: "immersed", resolution: 1 })).toBe(true);
		expect(getCachedPartition("full", "7:1:fused")).toEqual({ "a.md": 0, "b.md": 1 });
		expect(getCachedGranularityLadder("full")).toEqual([0.5, 1.5]);
		expect(getCachedPartition("immersed", "7:1:fused")).toEqual({ "a.md": 0 });
	});

	it("keeps granularity per graph across an immerse round-trip", () => {
		setCachedPartition("res-full", "7:1:fused", { "a.md": 0 });
		setCachedResolution("res-full", 1.0);

		enterGraphCache("res-immersed", { signature: "res-full", resolution: 1.0 });
		setCachedPartition("res-immersed", "7:4.2:fused", { "a.md": 0 });
		setCachedResolution("res-immersed", 4.2);

		expect(enterGraphCache("res-full", { signature: "res-immersed", resolution: 4.2 })).toBe(true);
		expect(getCachedResolution("res-full")).toBe(1.0);
		expect(getCachedResolution("res-immersed")).toBe(4.2);
	});

	it("leaves resolution null for a graph never assigned one", () => {
		setCachedPartition("fresh-a", "7:1:fused", { "a.md": 0 });
		enterGraphCache("fresh-b", { signature: "fresh-a", resolution: 2.2 });
		expect(getCachedResolution("fresh-b")).toBeNull();
		expect(getCachedResolution("fresh-a")).toBe(2.2);
	});

	it("does not keep a graph that never derived anything", () => {
		expect(enterGraphCache("empty")).toBe(false);
		enterGraphCache("elsewhere", { signature: "empty", resolution: 3 });
		expect(enterGraphCache("empty")).toBe(false);
		expect(getCachedResolution("empty")).toBeNull();
	});

	it("evicts the least recently used graph past the cap", () => {
		for (let i = 0; i < MAX_CACHED_GRAPHS + 4; i++) {
			setCachedPartition(`evict-${i}`, "7:1:fused", { "a.md": i });
		}
		expect(getCachedPartition("evict-0", "7:1:fused")).toBeUndefined();
		expect(getCachedPartition("evict-3", "7:1:fused")).toBeUndefined();
		expect(getCachedPartition("evict-4", "7:1:fused")).toEqual({ "a.md": 4 });
		expect(getCachedPartition(`evict-${MAX_CACHED_GRAPHS + 3}`, "7:1:fused")).toEqual({
			"a.md": MAX_CACHED_GRAPHS + 3,
		});
	});

	it("keeps a graph that is used again from being evicted", () => {
		setCachedPartition("keep", "7:1:fused", { "a.md": 0 });
		for (let i = 0; i < MAX_CACHED_GRAPHS + 4; i++) {
			setCachedPartition(`churn-${i}`, "7:1:fused", { "a.md": i });
			// A live tab keeps touching its graph.
			enterGraphCache("keep");
		}
		expect(getCachedPartition("keep", "7:1:fused")).toEqual({ "a.md": 0 });
	});
});

describe("two graph tabs", () => {
	beforeEach(() => resetTopicCachesForTests());

	/** Resolve after `ms`, so async "work" finishes interleaved. */
	const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

	it("never cross-contaminates when async writes from two tabs interleave", async () => {
		// Tab A ("exclude archives") and tab B ("only thoughts") start Leiden runs,
		// probe ladders and γ writes at the same time, finishing in mixed order.
		const tabA = async () => {
			enterGraphCache("sig-A");
			await sleep(5);
			setCachedPartition("sig-A", "7:1:fused", { "a.md": 0 });
			await sleep(10);
			setCachedGranularityLadder("sig-A", [0.5, 1]);
			setCachedResolution("sig-A", 1);
		};
		const tabB = async () => {
			enterGraphCache("sig-B");
			await sleep(1);
			setCachedPartition("sig-B", "7:1:fused", { "t.md": 3 });
			setCachedResolution("sig-B", 4.2);
			await sleep(12);
			setCachedGranularityLadder("sig-B", [2, 4.2]);
		};
		await Promise.all([tabA(), tabB()]);

		expect(getCachedPartition("sig-A", "7:1:fused")).toEqual({ "a.md": 0 });
		expect(getCachedPartition("sig-B", "7:1:fused")).toEqual({ "t.md": 3 });
		expect(getCachedGranularityLadder("sig-A")).toEqual([0.5, 1]);
		expect(getCachedGranularityLadder("sig-B")).toEqual([2, 4.2]);
		expect(getCachedResolution("sig-A")).toBe(1);
		expect(getCachedResolution("sig-B")).toBe(4.2);
	});

	it("records a tab's outgoing γ against that tab's graph, not the other tab's", () => {
		// The shared-slot race the old API had: the outgoing γ went to whichever
		// graph held the one active slot. Tab B entered last, so when tab A moved
		// on to a third graph, B's graph was archived with A's γ (1), and B
		// re-segmented at the wrong granularity the next time it came back.
		setCachedPartition("race-A", "7:1:fused", { "a.md": 0 });
		setCachedResolution("race-A", 1);
		enterGraphCache("race-A");
		setCachedPartition("race-B", "7:4.2:fused", { "b.md": 0 });
		setCachedResolution("race-B", 4.2);
		enterGraphCache("race-B");

		// Tab A changes its scope: it leaves race-A at γ 1.
		enterGraphCache("race-C", { signature: "race-A", resolution: 1 });

		expect(getCachedResolution("race-B")).toBe(4.2);
		expect(getCachedResolution("race-A")).toBe(1);
	});

	it("shares derivations between tabs that show the same graph", () => {
		setCachedPartition("same", "7:1:fused", { "a.md": 0 });
		// A second tab opening the same graph finds the partition at once.
		expect(enterGraphCache("same")).toBe(true);
		expect(getCachedPartition("same", "7:1:fused")).toEqual({ "a.md": 0 });
	});
});

describe("signature-addressed writes", () => {
	beforeEach(() => resetTopicCachesForTests());

	it("files a result for a graph nobody is on, ready when it returns", () => {
		setCachedPartition("unknown", "7:1:fused", { "u.md": 3 });
		expect(enterGraphCache("unknown")).toBe(true);
		expect(getCachedPartition("unknown", "7:1:fused")).toEqual({ "u.md": 3 });
	});

	it("clears one graph's partitions without touching another's", () => {
		setCachedPartition("clear-a", "7:1:fused", { "a.md": 0 });
		setCachedPartition("clear-b", "7:1:fused", { "b.md": 0 });
		setCachedGranularityLadder("clear-a", [1]);
		clearCachedPartitions("clear-a");
		expect(getCachedPartition("clear-a", "7:1:fused")).toBeUndefined();
		expect(getCachedGranularityLadder("clear-a")).toEqual([1]);
		expect(getCachedPartition("clear-b", "7:1:fused")).toEqual({ "b.md": 0 });
	});
});

describe("semantic edge set cache", () => {
	it("stores and retrieves edge sets by key, missing on unknown keys", () => {
		const edges: GraphEdge[] = [{ source: "a.md", target: "b.md", weight: 0.9, type: "semantic" }];
		setCachedSemanticEdges("sem-key-1", edges);
		expect(getCachedSemanticEdges("sem-key-1")).toEqual(edges);
		expect(getCachedSemanticEdges("sem-key-unknown")).toBeNull();
	});

	it("keeps multiple keys alive at once (immerse round-trip)", () => {
		const full: GraphEdge[] = [{ source: "a.md", target: "b.md", weight: 0.9, type: "semantic" }];
		const immersed: GraphEdge[] = [{ source: "a.md", target: "c.md", weight: 0.8, type: "semantic" }];
		setCachedSemanticEdges("sem-full", full);
		setCachedSemanticEdges("sem-immersed", immersed);
		expect(getCachedSemanticEdges("sem-full")).toEqual(full);
		expect(getCachedSemanticEdges("sem-immersed")).toEqual(immersed);
	});
});

describe("snapshotTopicCaches", () => {
	beforeEach(() => resetTopicCachesForTests());

	it("includes every graph that derived something, newest as the active signature", () => {
		setCachedPartition("snap-a", "7:1:fused", { "a.md": 0 });
		setCachedPartition("snap-b", "7:1:fused", { "b.md": 1 });
		setCachedResolution("snap-only-gamma", 2);

		const snapshot = snapshotTopicCaches();
		expect(snapshot.activeSignature).toBe("snap-b");
		expect(snapshot.graphs.get("snap-a")?.leiden.get("7:1:fused")).toEqual({ "a.md": 0 });
		expect(snapshot.graphs.get("snap-b")?.leiden.get("7:1:fused")).toEqual({ "b.md": 1 });
		expect(snapshot.graphs.has("snap-only-gamma")).toBe(false);
	});

	it("keeps the persisted payload small for a typical set of tabs", () => {
		// 16 graphs of 300 notes with 4 rungs each, as several tabs with immerse
		// round-trips would leave behind.
		for (let g = 0; g < MAX_CACHED_GRAPHS; g++) {
			for (let rung = 0; rung < 4; rung++) {
				const partition: Record<string, number> = {};
				for (let n = 0; n < 300; n++) partition[`folder ${g % 3}/note ${n}.md`] = (n + rung) % 12;
				setCachedPartition(`size-${g}`, `7:${rung}:fused`, partition);
			}
		}
		const bytes = JSON.stringify(encodeTopicCaches(snapshotTopicCaches())).length;
		// Paths are stored once per graph, so this stays well under a megabyte.
		expect(bytes).toBeLessThan(1_000_000);
	});
});
