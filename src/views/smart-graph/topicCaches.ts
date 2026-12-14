/**
 * Topic-derivation caches + restart persistence
 *
 * The expensive smart-graph derivations (Leiden partitions, the granularity
 * ladder, semantic edges, AI topic labels) are pure over the graph plus the
 * keys embedded in each entry, so staleness is handled by keying, not by
 * lifecycle. The caches live here — module-scoped, shared by every graph leaf
 * (they all describe the same vault) — so they survive closing and reopening
 * the view.
 *
 * **Multiple graphs are cached at once**, keyed by topology signature, and
 * every access names its graph (see {@link graphCaches}). That is what makes
 * immerse enter/exit and filter round-trips instant, and what lets several
 * graph tabs with different scopes run side by side without reading each
 * other's partitions. Semantic edge sets are keyed the same way (their cache
 * key embeds the wiki-graph signature).
 *
 * Everything is also persisted to IndexedDB (issue #404): each entry's
 * invalidation key already exists (graph topology signature, partition key,
 * the embedding index's `lastUpdated` stamp, topic membership signature), so
 * hydration is unconditional and the *consumers'* key checks decide what is
 * still valid. That makes the first graph open after an Obsidian restart as
 * instant as a reopen within a session — a stale persisted entry simply
 * misses its key and is recomputed exactly as before.
 *
 * Partitions are stored as one shared path list per graph plus per-partition
 * community arrays: the same 20k paths repeated across ~15 cached rungs would
 * otherwise dominate the payload.
 */

import type { GraphEdge } from "../../types/graph";
import { GRANULARITY_LADDER_RULES_KEY } from "../../utils/topicHierarchy";
import { toError } from "../../utils/toError";
import { getData } from "../../stores/dataStore.svelte";
import { Logger } from "../../utils/logging";

/** One graph's cached derivations, keyed in {@link graphCaches} by its topology signature. */
interface GraphCaches {
	/** Leiden partitions keyed by `${seed}:${resolution}:${edge mode}`. */
	leiden: Map<string, Record<string, number>>;
	/** The derived granularity ladder for this graph, restored on reopen. */
	granularityLadder: number[] | null;
	/**
	 * The γ this graph was last viewed at, so granularity is per-graph rather
	 * than one setting. Immersing and dialling the topics finer is a statement
	 * about the subset, not about the vault: without this, exiting immerse would
	 * leave the full graph re-segmented at the subset's γ. Null until someone
	 * has actually chosen a granularity for this graph.
	 */
	resolution: number | null;
	lastUsed: number;
}

/**
 * Every cached graph, keyed by topology signature.
 *
 * **There is no "active" graph here.** Until several graph tabs could be open
 * at once, the component worked against one module-level active slot that was
 * swapped whenever its graph changed, and the archive held the others. Every
 * async derivation (a Leiden run, a probe sweep, a labeling pass) that
 * finished after another leaf had swapped the slot read or wrote the wrong
 * graph; four bugs came from that, and the last one, recording the outgoing
 * γ against whatever the slot held, gave one tab the other's granularity.
 *
 * Now each leaf names the graph it means on every access, and the only shared
 * state is this map. Two tabs showing the same graph (same signature) share
 * its derivations, which is the point of caching them; two tabs with different
 * graphs cannot touch each other's.
 */
const graphCaches = new Map<string, GraphCaches>();

/**
 * Membership-signature → generated topic label. Deliberately global across
 * graphs: a topic present in both the full and an immersed graph is the same
 * topic and shares its name.
 */
const topicLabels = new Map<string, string>();

/** Graphs kept at once. Several tabs, each with immerse and filter round-trips. */
export const MAX_CACHED_GRAPHS = 16;

/** Cached semantic edge sets (full key → edges), bounded the same way. */
const semanticEdgeSets = new Map<string, { edges: GraphEdge[]; lastUsed: number }>();
export const MAX_CACHED_SEMANTIC_EDGE_SETS = 16;

/**
 * Monotonic use stamp. `Date.now()` ties within a millisecond, which made the
 * LRU order of entries touched in one burst arbitrary.
 */
let useClock = 0;
function nextUse(): number {
	useClock = Math.max(useClock + 1, Date.now());
	return useClock;
}

function evictOldest<T extends { lastUsed: number }>(map: Map<string, T>, maxSize: number): void {
	while (map.size > maxSize) {
		let oldestKey: string | null = null;
		let oldestUsed = Number.POSITIVE_INFINITY;
		for (const [key, entry] of map) {
			if (entry.lastUsed < oldestUsed) {
				oldestUsed = entry.lastUsed;
				oldestKey = key;
			}
		}
		if (oldestKey === null) return;
		map.delete(oldestKey);
	}
}

/** The entry for a graph, created on first write. */
function entryFor(signature: string): GraphCaches {
	let entry = graphCaches.get(signature);
	if (!entry) {
		entry = { leiden: new Map(), granularityLadder: null, resolution: null, lastUsed: nextUse() };
		graphCaches.set(signature, entry);
		evictOldest(graphCaches, MAX_CACHED_GRAPHS);
	} else {
		entry.lastUsed = nextUse();
	}
	return entry;
}

/**
 * A leaf moves from one graph to another (first build, scope change, immerse,
 * a vault edit that changed the topology).
 *
 * `previous` is *this leaf's* outgoing graph and the γ on screen for it; that γ
 * is recorded against it, so returning restores its own granularity. Returns
 * true when the incoming graph has derivations cached (a restore), so the
 * caller can apply them instead of starting over.
 */
export function enterGraphCache(signature: string, previous?: { signature: string; resolution: number }): boolean {
	if (previous?.signature && previous.signature !== signature) {
		const outgoing = graphCaches.get(previous.signature);
		// Only graphs that derived something are worth keeping a γ for.
		if (outgoing && (outgoing.leiden.size > 0 || outgoing.granularityLadder)) {
			outgoing.resolution = previous.resolution;
		}
	}
	const incoming = graphCaches.get(signature);
	if (!incoming) return false;
	incoming.lastUsed = nextUse();
	return incoming.leiden.size > 0 || incoming.granularityLadder !== null;
}

/** Record the γ a graph is being viewed at. */
export function setCachedResolution(signature: string, resolution: number): void {
	entryFor(signature).resolution = resolution;
}

/**
 * Store a Leiden partition against the graph it was computed for. Async work
 * passes the signature it started with, so a result that lands after the leaf
 * moved on is filed under its own graph, ready when that graph comes back.
 */
export function setCachedPartition(signature: string, key: string, communities: Record<string, number>): void {
	entryFor(signature).leiden.set(key, communities);
}

/** Read a partition from the graph it belongs to. */
export function getCachedPartition(signature: string, key: string): Record<string, number> | undefined {
	return graphCaches.get(signature)?.leiden.get(key);
}

/**
 * Drop every cached partition for a graph, keeping its other derivations.
 *
 * Used when the seed changes, or when accumulated live-update drift makes the
 * incremental votes untrustworthy: the partitions are invalid but the ladder
 * and γ still describe the same graph.
 */
export function clearCachedPartitions(signature: string): void {
	graphCaches.get(signature)?.leiden.clear();
}

/** The granularity ladder derived for a graph, if one has been. */
export function getCachedGranularityLadder(signature: string): number[] | null {
	return graphCaches.get(signature)?.granularityLadder ?? null;
}

/** The γ a graph was last viewed at, or null if nobody chose one. */
export function getCachedResolution(signature: string): number | null {
	return graphCaches.get(signature)?.resolution ?? null;
}

/** Store a derived granularity ladder against the graph it describes. */
export function setCachedGranularityLadder(signature: string, ladder: number[] | null): void {
	entryFor(signature).granularityLadder = ladder;
}

/** The membership-keyed topic label cache (global across graphs, see {@link topicLabels}). */
export function getTopicLabelCache(): Map<string, string> {
	return topicLabels;
}

/** Look up a cached semantic edge set by its full cache key. */
export function getCachedSemanticEdges(key: string): GraphEdge[] | null {
	const entry = semanticEdgeSets.get(key);
	if (!entry) return null;
	entry.lastUsed = nextUse();
	return entry.edges;
}

/** Cache a semantic edge set under its full cache key. */
export function setCachedSemanticEdges(key: string, edges: GraphEdge[]): void {
	semanticEdgeSets.set(key, { edges, lastUsed: nextUse() });
	evictOldest(semanticEdgeSets, MAX_CACHED_SEMANTIC_EDGE_SETS);
}

/** Forget everything in memory. Tests only. */
export function resetTopicCachesForTests(): void {
	graphCaches.clear();
	semanticEdgeSets.clear();
	topicLabels.clear();
}

// ============================================================================
// Serialization
// ============================================================================

/**
 * v2: multiple graphs (active + archived) instead of a single slot.
 * v3: each cached graph carries the γ it was last viewed at.
 * v4: granularity ladders are derived by different rules (readability cap,
 *     minimum step between rungs), so ladders cached under v3 describe a
 *     slider this build would never produce. Bump whenever the *derivation*
 *     changes — the cache is keyed by graph signature, which cannot notice
 *     that the code computing the value changed.
 */
const TOPIC_CACHE_VERSION = 4;

/** One graph's cached derivations, as carried in a snapshot. */
interface CachedGraphEntry {
	leiden: Map<string, Record<string, number>>;
	granularityLadder: number[] | null;
	/** The γ this graph was last viewed at; null when never chosen. */
	resolution: number | null;
	lastUsed: number;
}

/** All cache state as plain data — the unit that persistence round-trips. */
export interface TopicCacheSnapshot {
	/**
	 * The most recently used graph. Informational since graphs stopped having
	 * an active slot; kept so the persisted format did not change.
	 */
	activeSignature: string;
	/** Every cached graph, keyed by signature. */
	graphs: Map<string, CachedGraphEntry>;
	semanticEdges: Map<string, { edges: GraphEdge[]; lastUsed: number }>;
	topicLabels: Map<string, string>;
}

interface PersistedGraphCaches {
	signature: string;
	/** Union of every node path appearing in any of this graph's partitions. */
	nodePaths: string[];
	/** Partition key → community id per node, aligned with `nodePaths`; -1 = absent. */
	partitions: Record<string, number[]>;
	granularityLadder: number[] | null;
	/** Identity of the derivation rules that produced `granularityLadder`. */
	granularityLadderRules?: string;
	resolution: number | null;
	lastUsed: number;
}

export interface PersistedTopicCaches {
	version: number;
	activeSignature: string;
	graphs: PersistedGraphCaches[];
	semanticEdges: Array<{ key: string; edges: GraphEdge[]; lastUsed: number }>;
	topicLabels: Record<string, string>;
	savedAt: number;
}

/** Collect the live module state into a snapshot. */
export function snapshotTopicCaches(): TopicCacheSnapshot {
	const graphs: TopicCacheSnapshot["graphs"] = new Map();
	let activeSignature = "";
	let latest = Number.NEGATIVE_INFINITY;
	for (const [signature, entry] of graphCaches) {
		// An entry that never derived anything (only a γ) is not worth a restart.
		if (entry.leiden.size === 0 && !entry.granularityLadder) continue;
		graphs.set(signature, { ...entry });
		if (entry.lastUsed > latest) {
			latest = entry.lastUsed;
			activeSignature = signature;
		}
	}
	return {
		activeSignature,
		graphs,
		semanticEdges: new Map(semanticEdgeSets),
		topicLabels: new Map(topicLabels),
	};
}

/** Install a snapshot as the live module state (hydration). */
function restoreSnapshot(snapshot: TopicCacheSnapshot): void {
	graphCaches.clear();
	for (const [signature, entry] of snapshot.graphs) graphCaches.set(signature, { ...entry });
	evictOldest(graphCaches, MAX_CACHED_GRAPHS);
	for (const [key, entry] of snapshot.semanticEdges) semanticEdgeSets.set(key, entry);
	evictOldest(semanticEdgeSets, MAX_CACHED_SEMANTIC_EDGE_SETS);
	for (const [key, label] of snapshot.topicLabels) topicLabels.set(key, label);
}

function encodeGraph(signature: string, entry: CachedGraphEntry): PersistedGraphCaches {
	const pathIndex = new Map<string, number>();
	for (const partition of entry.leiden.values()) {
		for (const path of Object.keys(partition)) {
			if (!pathIndex.has(path)) pathIndex.set(path, pathIndex.size);
		}
	}
	const nodePaths = [...pathIndex.keys()];
	const partitions: Record<string, number[]> = {};
	for (const [key, partition] of entry.leiden) {
		const communities = new Array<number>(nodePaths.length).fill(-1);
		for (const [path, community] of Object.entries(partition)) {
			const index = pathIndex.get(path);
			if (index !== undefined) communities[index] = community;
		}
		partitions[key] = communities;
	}
	return {
		signature,
		nodePaths,
		partitions,
		granularityLadder: entry.granularityLadder ? [...entry.granularityLadder] : null,
		granularityLadderRules: GRANULARITY_LADDER_RULES_KEY,
		resolution: entry.resolution,
		lastUsed: entry.lastUsed,
	};
}

export function encodeTopicCaches(snapshot: TopicCacheSnapshot): PersistedTopicCaches {
	return {
		version: TOPIC_CACHE_VERSION,
		activeSignature: snapshot.activeSignature,
		graphs: [...snapshot.graphs].map(([signature, entry]) => encodeGraph(signature, entry)),
		semanticEdges: [...snapshot.semanticEdges].map(([key, entry]) => ({
			key,
			edges: entry.edges.map((edge) => ({ ...edge })),
			lastUsed: entry.lastUsed,
		})),
		topicLabels: Object.fromEntries(snapshot.topicLabels),
		savedAt: Date.now(),
	};
}

function decodeGraph(raw: unknown): { signature: string; entry: CachedGraphEntry } | null {
	if (typeof raw !== "object" || raw === null) return null;
	const persisted = raw as Partial<PersistedGraphCaches>;
	if (typeof persisted.signature !== "string") return null;
	if (
		!Array.isArray(persisted.nodePaths) ||
		typeof persisted.partitions !== "object" ||
		persisted.partitions === null
	)
		return null;

	const nodePaths = persisted.nodePaths.filter((path): path is string => typeof path === "string");
	if (nodePaths.length !== persisted.nodePaths.length) return null;

	const leiden = new Map<string, Record<string, number>>();
	for (const [key, communities] of Object.entries(persisted.partitions)) {
		if (!Array.isArray(communities) || communities.length !== nodePaths.length) return null;
		const partition: Record<string, number> = {};
		for (let i = 0; i < communities.length; i++) {
			const community = communities[i];
			if (typeof community !== "number") return null;
			if (community >= 0) partition[nodePaths[i]] = community;
		}
		leiden.set(key, partition);
	}

	// A ladder derived under different rules describes a slider this build
	// would never produce — drop it so it is re-probed rather than restored.
	const rulesMatch = persisted.granularityLadderRules === GRANULARITY_LADDER_RULES_KEY;
	const ladder = rulesMatch ? persisted.granularityLadder : null;
	return {
		signature: persisted.signature,
		entry: {
			leiden,
			granularityLadder: Array.isArray(ladder) && ladder.every((g) => typeof g === "number") ? [...ladder] : null,
			resolution: typeof persisted.resolution === "number" ? persisted.resolution : null,
			lastUsed: typeof persisted.lastUsed === "number" ? persisted.lastUsed : 0,
		},
	};
}

/**
 * Decode a persisted payload back into a snapshot, or `null` when it is from
 * a different schema version or structurally not what we wrote. No content
 * validation beyond that — every entry is key-checked by its consumer anyway.
 */
export function decodeTopicCaches(raw: unknown): TopicCacheSnapshot | null {
	if (typeof raw !== "object" || raw === null) return null;
	const persisted = raw as Partial<PersistedTopicCaches>;
	if (persisted.version !== TOPIC_CACHE_VERSION) return null;
	if (typeof persisted.activeSignature !== "string" || !Array.isArray(persisted.graphs)) return null;

	const graphs: TopicCacheSnapshot["graphs"] = new Map();
	for (const rawGraph of persisted.graphs) {
		const decoded = decodeGraph(rawGraph);
		if (!decoded) return null;
		graphs.set(decoded.signature, decoded.entry);
	}

	const semanticEdges: TopicCacheSnapshot["semanticEdges"] = new Map();
	for (const entry of persisted.semanticEdges ?? []) {
		if (typeof entry?.key !== "string" || !Array.isArray(entry.edges)) continue;
		semanticEdges.set(entry.key, {
			edges: entry.edges,
			lastUsed: typeof entry.lastUsed === "number" ? entry.lastUsed : 0,
		});
	}

	return {
		activeSignature: persisted.activeSignature,
		graphs,
		semanticEdges,
		topicLabels: new Map(
			Object.entries(persisted.topicLabels ?? {}).filter(
				(entry): entry is [string, string] => typeof entry[1] === "string",
			),
		),
	};
}

// ============================================================================
// IndexedDB persistence
// ============================================================================

const DB_NAME_PREFIX = "s2b-topic-cache";
const DB_VERSION = 1;
const STORE_NAME = "caches";
const RECORD_KEY = "topic-caches";
const SAVE_DEBOUNCE_MS = 3000;

/**
 * How long to wait on a blocked `indexedDB.open` before failing with a real error.
 * Mirrors the constant in HNSWVectorStore / MiniSearchService.
 */
const OPEN_BLOCKED_TIMEOUT_MS = 10_000;

function openDatabase(): Promise<IDBDatabase> {
	const dbName = `${DB_NAME_PREFIX}-${getData().vaultSlug}`;
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(dbName, DB_VERSION);
		let settled = false;
		let blockedTimer: number | null = null;

		const finish = (fn: () => void) => {
			if (settled) return;
			settled = true;
			if (blockedTimer !== null) window.clearTimeout(blockedTimer);
			fn();
		};

		request.onupgradeneeded = () => {
			if (!request.result.objectStoreNames.contains(STORE_NAME)) {
				request.result.createObjectStore(STORE_NAME);
			}
		};

		// A blocked open fires neither `success` nor `error`, so without this the
		// promise never settles — hanging whichever caller awaited it. Latent while
		// DB_VERSION is 1 (no upgrade has ever run, so `blocked` cannot fire), but it
		// arms itself the day the version is bumped. Matches the guards in
		// HNSWVectorStore.openIndexedDB and MiniSearchService.open.
		request.onblocked = () => {
			Logger.warn(
				`[SmartGraph] Topic-cache DB open blocked on "${dbName}" — another connection is still open. ` +
					`Waiting ${OPEN_BLOCKED_TIMEOUT_MS}ms for it to close.`,
			);
			if (blockedTimer !== null) window.clearTimeout(blockedTimer);
			blockedTimer = window.setTimeout(() => {
				finish(() =>
					reject(
						new Error(
							`Timed out opening the topic-cache database "${dbName}": another Obsidian window has it open with an older version.`,
						),
					),
				);
			}, OPEN_BLOCKED_TIMEOUT_MS);
		};

		request.onsuccess = () => {
			const db = request.result;
			// Yield to a future upgrade from another connection instead of being the
			// one that blocks it. Every caller opens, uses and closes the handle, so
			// there is no long-lived state to reconcile on close.
			db.onversionchange = () => {
				Logger.warn(
					`[SmartGraph] Another connection requested a version upgrade of "${dbName}" — closing ours to let it proceed.`,
				);
				db.close();
			};
			finish(() => resolve(db));
		};
		request.onerror = () =>
			finish(() => reject(toError(request.error, "Failed to open the graph cache database.")));
	});
}

async function readPersisted(): Promise<unknown> {
	const db = await openDatabase();
	try {
		return await new Promise((resolve, reject) => {
			const tx = db.transaction(STORE_NAME, "readonly");
			const request = tx.objectStore(STORE_NAME).get(RECORD_KEY);
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(toError(request.error, "Failed to read the graph cache."));
		});
	} finally {
		db.close();
	}
}

async function writePersisted(payload: PersistedTopicCaches): Promise<void> {
	const db = await openDatabase();
	try {
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction(STORE_NAME, "readwrite");
			tx.objectStore(STORE_NAME).put(payload, RECORD_KEY);
			tx.oncomplete = () => resolve();
			tx.onerror = () => reject(toError(tx.error, "Failed to write the graph cache."));
		});
	} finally {
		db.close();
	}
}

let hydration: Promise<void> | null = null;

/**
 * Hydrate the caches from IndexedDB, once per plugin load.
 *
 * Callers await this before their first cache read; later calls resolve
 * immediately. Hydration never *overwrites* in-session state: if any Leiden
 * entry exists already, this session has fresher derivations than the disk
 * copy and the load is skipped.
 */
export function loadPersistedTopicCaches(): Promise<void> {
	if (hydration) return hydration;
	hydration = (async () => {
		if (typeof indexedDB === "undefined") return;
		const start = performance.now();
		const decoded = decodeTopicCaches(await readPersisted());
		if (!decoded || graphCaches.size > 0) return;
		restoreSnapshot(decoded);
		Logger.info(
			`[SmartGraph] Restored topic caches (${decoded.graphs.size} graph(s), ` +
				`${decoded.semanticEdges.size} semantic edge set(s)) in ${Math.round(performance.now() - start)}ms`,
		);
	})().catch((error) => {
		Logger.warn("[SmartGraph] Could not restore persisted topic caches:", error);
	});
	return hydration;
}

let saveTimer: number | null = null;

/**
 * Persist the current caches, debounced — derivations land in bursts (probe
 * ladder, hierarchy, labels), and one write at the end covers all of them.
 * An entirely empty cache is never written: it would clobber a useful
 * persisted copy with the transient state right after an invalidation, before
 * the fresh run (which triggers its own save) has landed.
 */
export function scheduleTopicCacheSave(): void {
	if (typeof indexedDB === "undefined") return;
	if (saveTimer != null) window.clearTimeout(saveTimer);
	saveTimer = window.setTimeout(() => {
		saveTimer = null;
		const snapshot = snapshotTopicCaches();
		if (snapshot.graphs.size === 0) return;
		const payload = encodeTopicCaches(snapshot);
		Logger.info(
			`[SmartGraph] Persisting topic caches: ${snapshot.graphs.size} graph(s), ` +
				`${snapshot.semanticEdges.size} semantic edge set(s), ~${Math.round(JSON.stringify(payload).length / 1024)} KB`,
		);
		writePersisted(payload).catch((error) => {
			Logger.warn("[SmartGraph] Could not persist topic caches:", error);
		});
	}, SAVE_DEBOUNCE_MS);
}
