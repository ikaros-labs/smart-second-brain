/**
 * What the graph's Scope pickers offer: folders worth scoping to, with how many
 * notes each one holds.
 *
 * Pure (no Obsidian or Svelte imports) so the list logic is unit-tested apart
 * from the suggest modal that shows it.
 */
import { isNonEmbeddableExtension } from "./fileFiltering";

/** The slice of a vault file the folder list needs. */
export interface ScopeFileLike {
	path: string;
	extension: string;
}

export interface ScopeFolderOption {
	/** Vault-relative folder path, no trailing slash. */
	path: string;
	/** Notes in the folder, subfolders included. */
	count: number;
}

/**
 * Whether a file counts as a note for the scope pickers: Markdown only when
 * the graph is Markdown-only, otherwise any file that isn't an attachment
 * (images, audio, video, archives). A folder of tweet screenshots is never a
 * meaningful scope, even though with Markdown-only off the graph draws the
 * images themselves.
 */
export function countsAsScopeNote(file: ScopeFileLike, markdownOnly: boolean): boolean {
	const extension = file.extension.toLowerCase();
	if (extension === "md") return true;
	return !markdownOnly && !isNonEmbeddableExtension(extension);
}

/**
 * Every folder holding at least one note (directly or in a subfolder), with its
 * recursive note count. Attachment-only folders never appear. Ordered for an
 * empty query: top-level folders first, then the rest, each by path.
 *
 * `files` should already be the graph's file set (agent machinery excluded).
 */
export function buildScopeFolderOptions(files: readonly ScopeFileLike[], markdownOnly: boolean): ScopeFolderOption[] {
	const counts = new Map<string, number>();
	for (const file of files) {
		if (!countsAsScopeNote(file, markdownOnly)) continue;
		const parts = file.path.split("/");
		for (let depth = 1; depth < parts.length; depth++) {
			const folder = parts.slice(0, depth).join("/");
			counts.set(folder, (counts.get(folder) ?? 0) + 1);
		}
	}
	const isTopLevel = (path: string) => !path.includes("/");
	return [...counts.entries()]
		.map(([path, count]) => ({ path, count }))
		.sort((a, b) => Number(isTopLevel(b.path)) - Number(isTopLevel(a.path)) || a.path.localeCompare(b.path));
}

/** The options a row still offers: everything not already a chip in it. */
export function selectableScopeFolders(
	options: readonly ScopeFolderOption[],
	picked: readonly string[],
): ScopeFolderOption[] {
	const taken = new Set(picked);
	return options.filter((option) => !taken.has(option.path));
}

/**
 * Names for a short scope label: the first `max` items, and how many more
 * there are. Folders show their last segment (`2023`, not `4. Archives/2023`)
 * because the label is a glance, and the full list sits in its tooltip.
 */
export function shortScopeItems(items: string[], max = 2): { names: string[]; more: number } {
	const names = items.slice(0, max).map((item) => (item.startsWith("#") ? item : (item.split("/").pop() ?? item)));
	return { names, more: Math.max(0, items.length - max) };
}
