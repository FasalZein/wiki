/**
 * When an agent opens or edits a file that a wiki page covers, the tool result
 * gets one more line: `Wiki page: <title> (<path>)`. Once per page and session.
 *
 * It starts no process and never waits for the vault: the pages load in the
 * background, and a file opened before that is answered with a later result.
 * A script gets its results unchanged. Its line goes on the result of the
 * codemode call itself, which is what the model reads.
 *
 * A missing or broken vault means no line, and no message.
 */
import { homedir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { pathFits, repoFinder } from "./match.ts";
import { type Page, pageReader } from "./pages.ts";

const OPENS = new Set(["read", "edit", "write"]);
const REFRESH_MS = 10 * 60_000;
const ENTRY = "wiki-pointer";

function absolute(path: string, cwd: string): string {
	if (path.startsWith("file://")) return fileURLToPath(path);
	return resolve(cwd, path.replace(/^~(?=\/|$)/, homedir()));
}

export default function wikiPointer(pi: ExtensionAPI) {
	const vault = process.env.WIKI_VAULT;
	if (!vault) return;
	const readPages = pageReader(resolve(vault));
	let repoOf = repoFinder();
	const shown = new Set<string>();
	const opened = new Set<string>();
	// Undefined until the first load has ended, well or not.
	let pages: Page[] | undefined;
	let loading = false;
	let loadedAt = 0;

	function load() {
		if (loading) return;
		loading = true;
		repoOf = repoFinder();
		readPages()
			.then((fresh) => { pages = fresh; }, () => { pages ??= []; })
			.finally(() => {
				loading = false;
				loadedAt = Date.now();
			});
	}

	/** The pages for the files opened so far that this session has not seen. */
	function unseen(all: Page[]): Page[] {
		const files = [...opened].flatMap((file) => repoOf(file) ?? []);
		opened.clear();
		return all.filter((page) => !shown.has(page.path)
			&& files.some((file) => page.covers.some((c) => c.repo === file.repo && pathFits(c.path, file.path))));
	}

	pi.on("session_start", (_event, ctx) => {
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type !== "custom" || entry.customType !== ENTRY || !Array.isArray(entry.data)) continue;
			for (const path of entry.data) shown.add(path);
		}
		load();
	});

	pi.on("tool_result", (event, ctx) => {
		try {
			const { path } = event.input;
			if (OPENS.has(event.toolName) && !event.isError && typeof path === "string") opened.add(absolute(path, ctx.cwd));
			// A nested result goes to the calling script, not to the model.
			if (event.parentToolCallId || opened.size === 0) return;
			if (Date.now() - loadedAt > REFRESH_MS) load();
			if (!pages) return;
			const found = unseen(pages);
			if (found.length === 0) return;
			for (const page of found) shown.add(page.path);
			pi.appendEntry(ENTRY, found.map((page) => page.path));
			const text = found.map((page) => `Wiki page: ${page.title} (${page.path})`).join("\n");
			return { content: [...event.content, { type: "text" as const, text }], structuredContent: event.structuredContent };
		} catch {
			// Pi shows an error of a handler in the chat. A lost pointer is not worth that.
			return;
		}
	});
}
