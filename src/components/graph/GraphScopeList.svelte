<script lang="ts">
/**
 * One side of the graph's scope (include or exclude): a picker of the vault's
 * folders and tags plus the chosen ones as removable chips.
 *
 * A native `<select>` rather than a typed suggester: picking from what exists
 * is all the scope needs, it works the same on touch devices, and folder names
 * with spaces or dots (`4. Archives`) are just option labels.
 */
import Icon from "../ui/Icon.svelte";
import SettingContainer from "../settings/SettingContainer.svelte";
import { t } from "../../i18n";

interface Props {
	name: string;
	desc: string;
	folders: string[];
	tags: string[];
	availableFolders: string[];
	availableTags: string[];
	onchange: (folders: string[], tags: string[]) => void;
}

let { name, desc, folders, tags, availableFolders, availableTags, onchange }: Props = $props();

const FOLDER_PREFIX = "folder:";
const TAG_PREFIX = "tag:";

/** Bound to the select; reset to "" after each pick so it always reads as "Add…". */
let picked = $state("");

let options = $derived([
	{
		label: t("graph.controls.scope.picker_folders"),
		options: availableFolders.map((folder) => ({
			display: folder,
			value: `${FOLDER_PREFIX}${folder}`,
			disabled: folders.includes(folder),
		})),
	},
	{
		label: t("graph.controls.scope.picker_tags"),
		options: availableTags.map((tag) => ({
			display: tag,
			value: `${TAG_PREFIX}${tag}`,
			disabled: tags.includes(tag),
		})),
	},
]);

function handlePick(value: string) {
	if (value.startsWith(FOLDER_PREFIX)) {
		const folder = value.slice(FOLDER_PREFIX.length);
		if (!folders.includes(folder)) onchange([...folders, folder], tags);
	} else if (value.startsWith(TAG_PREFIX)) {
		const tag = value.slice(TAG_PREFIX.length);
		if (!tags.includes(tag)) onchange(folders, [...tags, tag]);
	}
	picked = "";
}
</script>

<SettingContainer {name} {desc} compact>
  <!-- A raw select rather than ui/Dropdown: the "Add…" placeholder has to sit
       outside the Folders/Tags groups, which Dropdown's options-or-groups
       shape can't express. Obsidian's own `dropdown` class keeps the look. -->
  <select
    class="dropdown s2b-scope-picker"
    aria-label={name}
    bind:value={picked}
    onchange={() => handlePick(picked)}
  >
    <option value="" disabled>{t("graph.controls.scope.add_placeholder")}</option>
    {#each options as group (group.label)}
      {#if group.options.length > 0}
        <optgroup label={group.label}>
          {#each group.options as option (option.value)}
            <option value={option.value} disabled={option.disabled}>{option.display}</option>
          {/each}
        </optgroup>
      {/if}
    {/each}
  </select>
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

  select.s2b-scope-picker {
    max-width: 160px;
  }
</style>
