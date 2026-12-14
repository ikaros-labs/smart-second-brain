import { type App, FuzzySuggestModal, type FuzzyMatch, setIcon } from "obsidian";
import { t } from "../../i18n";
import type { SavedGraph } from "../../views/smart-graph/savedGraphs";
import { applyPromptSafeArea } from "./promptLayout";

export interface SavedGraphSuggestActions {
	onOpen: (graph: SavedGraph) => void;
	onRename: (graph: SavedGraph) => void;
	onDelete: (graph: SavedGraph) => void;
}

/**
 * "Open saved graph": type to find a saved graph by name. Each row carries
 * rename and delete buttons, so managing the list needs no second surface.
 * The buttons close the picker first; the rename prompt or delete confirmation
 * that follows is its own modal.
 */
export class SavedGraphSuggestModal extends FuzzySuggestModal<SavedGraph> {
	constructor(
		app: App,
		private readonly graphs: SavedGraph[],
		private readonly actions: SavedGraphSuggestActions,
	) {
		super(app);
		this.setPlaceholder(t("graph.saved.open_placeholder"));
		this.emptyStateText = t("graph.saved.none");
		this.modalEl.addClass("s2b-saved-graph-suggest-modal");
	}

	onOpen(): void {
		void super.onOpen();
		applyPromptSafeArea(this.modalEl);
	}

	getItems(): SavedGraph[] {
		// Most recently saved first when nothing is typed.
		return [...this.graphs].sort((a, b) => b.savedAt - a.savedAt);
	}

	getItemText(item: SavedGraph): string {
		return item.name;
	}

	renderSuggestion(match: FuzzyMatch<SavedGraph>, el: HTMLElement): void {
		el.addClass("s2b-saved-graph-suggestion");
		const title = el.createDiv({ cls: "s2b-saved-graph-suggestion-title" });
		super.renderSuggestion(match, title);
		const buttons = el.createDiv({ cls: "s2b-saved-graph-suggestion-actions" });
		const button = (icon: string, label: string, run: (graph: SavedGraph) => void) => {
			const b = buttons.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			// Mousedown would otherwise pick the row before the click lands.
			b.addEventListener("mousedown", (evt) => evt.stopPropagation());
			b.addEventListener("click", (evt) => {
				evt.preventDefault();
				evt.stopPropagation();
				this.close();
				run(match.item);
			});
		};
		button("pencil", t("graph.saved.rename"), this.actions.onRename);
		button("trash-2", t("graph.saved.delete"), this.actions.onDelete);
	}

	onChooseItem(item: SavedGraph): void {
		this.actions.onOpen(item);
	}
}
