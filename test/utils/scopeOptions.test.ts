import { describe, expect, it } from "vitest";

import {
	buildScopeFolderOptions,
	countsAsScopeNote,
	type ScopeFileLike,
	selectableScopeFolders,
} from "../../src/utils/scopeOptions";

function files(...paths: string[]): ScopeFileLike[] {
	return paths.map((path) => ({ path, extension: path.split(".").pop() ?? "" }));
}

const VAULT = files(
	"inbox.md",
	"4. Archives/old.md",
	"4. Archives/2023/q1.md",
	"4. Archives/2023/q2.md",
	"3. Resources/X/thread.md",
	"3. Resources/X/assets/1790000000001/img.png",
	"3. Resources/X/assets/1790000000002/clip.mp4",
	"3. Resources/X/paper.pdf",
	"Мысли/идея.md",
	"Scans/receipt.jpg",
	"Papers/only.pdf",
);

describe("buildScopeFolderOptions", () => {
	it("hides folders that hold only attachments", () => {
		const paths = buildScopeFolderOptions(VAULT, true).map((o) => o.path);
		expect(paths).not.toContain("Scans");
		expect(paths).not.toContain("3. Resources/X/assets");
		expect(paths).not.toContain("3. Resources/X/assets/1790000000001");
		expect(paths).not.toContain("3. Resources/X/assets/1790000000002");
		// Markdown-only hides a PDF-only folder too.
		expect(paths).not.toContain("Papers");
	});

	it("counts notes in subfolders too", () => {
		const options = buildScopeFolderOptions(VAULT, true);
		const count = (path: string) => options.find((o) => o.path === path)?.count;
		expect(count("4. Archives")).toBe(3);
		expect(count("4. Archives/2023")).toBe(2);
		expect(count("3. Resources")).toBe(1);
		expect(count("Мысли")).toBe(1);
	});

	it("follows the Markdown-only setting, but never counts attachments", () => {
		const options = buildScopeFolderOptions(VAULT, false);
		const count = (path: string) => options.find((o) => o.path === path)?.count;
		expect(count("Papers")).toBe(1);
		expect(count("3. Resources/X")).toBe(2);
		expect(count("Scans")).toBeUndefined();
		expect(count("3. Resources/X/assets")).toBeUndefined();
	});

	it("lists top-level folders first, then the rest, each by path", () => {
		expect(buildScopeFolderOptions(VAULT, true).map((o) => o.path)).toEqual([
			"3. Resources",
			"4. Archives",
			"Мысли",
			"3. Resources/X",
			"4. Archives/2023",
		]);
	});

	it("never lists the vault root as a folder", () => {
		expect(buildScopeFolderOptions(files("a.md", "b.md"), true)).toEqual([]);
	});
});

describe("selectableScopeFolders", () => {
	it("leaves out folders already picked in the row", () => {
		const options = buildScopeFolderOptions(VAULT, true);
		expect(selectableScopeFolders(options, ["4. Archives", "Мысли"]).map((o) => o.path)).toEqual([
			"3. Resources",
			"3. Resources/X",
			"4. Archives/2023",
		]);
	});
});

describe("countsAsScopeNote", () => {
	it("treats Markdown as a note regardless of case and setting", () => {
		expect(countsAsScopeNote({ path: "a.MD", extension: "MD" }, true)).toBe(true);
		expect(countsAsScopeNote({ path: "a.png", extension: "png" }, false)).toBe(false);
		expect(countsAsScopeNote({ path: "a.canvas", extension: "canvas" }, false)).toBe(true);
	});
});
