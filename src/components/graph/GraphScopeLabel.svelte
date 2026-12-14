<script lang="ts">
import { t } from "../../i18n";
import { type GraphScope, isGraphScopeActive } from "../../types/graph";
import { shortScopeItems } from "../../utils/scopeOptions";

/**
 * A quiet label in the canvas corner saying which slice of the vault this
 * graph shows, so a filtered graph is obvious with the panel closed and two
 * tabs side by side can be told apart. Renders nothing for the whole vault.
 */
let { scope, noteCount }: { scope: GraphScope; noteCount: number } = $props();

function phrase(items: string[]): string {
	const { names, more } = shortScopeItems(items);
	const joined = names.join(", ");
	return more > 0 ? t("graph.canvas_scope.more", { items: joined, count: more }) : joined;
}

const label = $derived.by(() => {
	const parts: string[] = [];
	const included = [...scope.includeFolders, ...scope.includeTags];
	const excluded = [...scope.excludeFolders, ...scope.excludeTags];
	if (included.length > 0) parts.push(t("graph.canvas_scope.only", { items: phrase(included) }));
	if (excluded.length > 0) parts.push(t("graph.canvas_scope.without", { items: phrase(excluded) }));
	parts.push(t("graph.controls.stats.notes", { count: noteCount }));
	return parts.join(" · ");
});

const tooltip = $derived(
	[
		...[...scope.includeFolders, ...scope.includeTags].map((item) => `+ ${item}`),
		...[...scope.excludeFolders, ...scope.excludeTags].map((item) => `− ${item}`),
	].join("\n"),
);
</script>

{#if isGraphScopeActive(scope)}
  <div class="s2b-graph-scope-label" title={tooltip} data-testid="graph-scope-label">{label}</div>
{/if}

<style>
  .s2b-graph-scope-label {
    min-width: 0;
    font-size: var(--font-ui-smaller);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: auto;
  }
</style>
