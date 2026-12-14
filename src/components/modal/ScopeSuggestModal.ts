import { type App, FuzzySuggestModal, type FuzzyMatch } from "obsidian";
import { applyPromptSafeArea } from "./promptLayout";

export interface ScopeSuggestItem {
	/** What is stored and fuzzy-matched: a folder path or a `#tag`. */
	value: string;
	/** Shown after the value as ` · N`, when known. */
	count?: number;
}

/**
 * Type-to-search picker for a graph scope's folders or tags, the same surface
 * as core's "Move file to…": Obsidian's fuzzy matcher, so "arch" finds
 * `4. Archives` and Cyrillic or spaced names match as typed. With an empty
 * query it lists the items in the order given.
 */
export class ScopeSuggestModal extends FuzzySuggestModal<ScopeSuggestItem> {
	constructor(
		app: App,
		private readonly items: ScopeSuggestItem[],
		placeholder: string,
		private readonly onPick: (value: string) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.limit = 200;
		this.modalEl.addClass("s2b-scope-suggest-modal");
	}

	onOpen(): void {
		void super.onOpen();
		applyPromptSafeArea(this.modalEl);
	}

	getItems(): ScopeSuggestItem[] {
		return this.items;
	}

	getItemText(item: ScopeSuggestItem): string {
		return item.value;
	}

	renderSuggestion(match: FuzzyMatch<ScopeSuggestItem>, el: HTMLElement): void {
		super.renderSuggestion(match, el);
		if (match.item.count !== undefined) {
			el.createSpan({ cls: "s2b-scope-suggest-count", text: ` · ${match.item.count}` });
		}
	}

	onChooseItem(item: ScopeSuggestItem): void {
		this.onPick(item.value);
	}
}
