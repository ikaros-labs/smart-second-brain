<script lang="ts">
/**
 * One side of the graph's scope (include or exclude): buttons that open a
 * type-to-search picker over the vault's folders or tags, plus the chosen ones
 * as removable chips.
 *
 * The picker is Obsidian's own fuzzy suggest modal (like core's "Move file
 * to…"), not a list in the panel: a real vault has thousands of folders, and
 * typing "arch" should find `4. Archives` at once.
 */
import Button from "../ui/Button.svelte";
import Icon from "../ui/Icon.svelte";
import SettingContainer from "../settings/SettingContainer.svelte";
import { ScopeSuggestModal } from "../modal/ScopeSuggestModal";
import { getPlugin } from "../../stores/state.svelte";
import { selectableScopeFolders, type ScopeFolderOption } from "../../utils/scopeOptions";
import { t } from "../../i18n";

interface Props {
	name: string;
	desc: string;
	folders: string[];
	tags: string[];
	availableFolders: ScopeFolderOption[];
	availableTags: string[];
	onchange: (folders: string[], tags: string[]) => void;
}

let { name, desc, folders, tags, availableFolders, availableTags, onchange }: Props = $props();

function pickFolder() {
	const items = selectableScopeFolders(availableFolders, folders).map((option) => ({
		value: option.path,
		count: option.count,
	}));
	new ScopeSuggestModal(getPlugin().app, items, t("graph.controls.scope.search_folders"), (folder) => {
		if (!folders.includes(folder)) onchange([...folders, folder], tags);
	}).open();
}

function pickTag() {
	const items = availableTags.filter((tag) => !tags.includes(tag)).map((tag) => ({ value: tag }));
	new ScopeSuggestModal(getPlugin().app, items, t("graph.controls.scope.search_tags"), (tag) => {
		if (!tags.includes(tag)) onchange(folders, [...tags, tag]);
	}).open();
}
</script>

<SettingContainer {name} {desc} compact>
  <Button iconId="folder-plus" tooltip={t("graph.controls.scope.add_folder")} onClick={pickFolder} />
  <Button iconId="tag" tooltip={t("graph.controls.scope.add_tag")} onClick={pickTag} />
</SettingContainer>
{#if folders.length > 0 || tags.length > 0}
  <div class="s2b-scope-chips">
    {#each folders as folder (folder)}
      <span class="s2b-scope-chip">
        <Icon name="folder" size="xs" />
        <span class="s2b-scope-chip-label">{folder}</span>
        <button
          type="button"
          class="clickable-icon s2b-scope-chip-remove"
          aria-label={t("graph.controls.scope.remove_aria", { item: folder })}
          onclick={() => onchange(
            folders.filter((f) => f !== folder),
            tags,
          )}
        >
          <Icon name="x" size="xs" />
        </button>
      </span>
    {/each}
    {#each tags as tag (tag)}
      <span class="s2b-scope-chip">
        <Icon name="tag" size="xs" />
        <span class="s2b-scope-chip-label">{tag}</span>
        <button
          type="button"
          class="clickable-icon s2b-scope-chip-remove"
          aria-label={t("graph.controls.scope.remove_aria", { item: tag })}
          onclick={() => onchange(
            folders,
            tags.filter((x) => x !== tag),
          )}
        >
          <Icon name="x" size="xs" />
        </button>
      </span>
    {/each}
  </div>
{/if}

<style>
  .s2b-scope-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    /* Line up with the rows above: Obsidian pads each grouped setting row by
       these variables, and the chips sit outside a row. */
    padding: 0 var(--setting-items-padding-x, 20px) var(--setting-items-padding-y, 8px);
  }

  .s2b-scope-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    padding: 1px 2px 1px 6px;
    border-radius: var(--radius-s);
    background: var(--background-modifier-hover);
    color: var(--text-normal);
    font-size: var(--font-ui-smaller);
  }

  .s2b-scope-chip-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .s2b-scope-chip-remove {
    padding: 2px;
  }
</style>
