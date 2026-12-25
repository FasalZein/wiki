import { readdir, readFile, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";
import { parsePattern, type RepoPath } from "./match.ts";

/** A live page that names the files it covers. */
export interface Page {
	title: string;
	path: string;
	covers: RepoPath[];
}

// Pages in these places never answer for a file. Dot folders are skipped too.
const SKIP = new Set(["archive", "inbox", "node_modules", "assets"]);
const GENERATED = /^(index|runbooks)\.md$|^projects\/[^/]+\/index\.md$/;
// With these rules a user's note can have such a name. A list of the program names no files, so it never counts.
const SIMPLE = /^rules:\s*["']?simple\b/m;
const AT_ONCE = 8;

/** The wiki that the program takes without --vault: WIKI_VAULT, else the path in the default file. */
export function vaultFolder(env: NodeJS.ProcessEnv = process.env): string | undefined {
	if (env.WIKI_VAULT) return resolve(env.WIKI_VAULT);
	const base = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), ".config");
	if (!isAbsolute(base)) return undefined;
	try {
		const lines = readFileSync(join(base, "wiki/vault"), "utf8").replace(/^\uFEFF/, "").split("\n").map((line) => line.trim()).filter(Boolean);
		return lines.length === 1 && isAbsolute(lines[0]!) ? lines[0] : undefined;
	} catch {
		return undefined;
	}
}

const oneLine = (text: string) => text.replace(/[\s\p{Cc}]+/gu, " ").trim();

function readPage(path: string, text: string): Page | undefined {
	// Most pages name no files, so most headers need no YAML parser.
	if (!text.slice(0, text.indexOf("\n---", 3)).includes("applies_to")) return undefined;
	const { frontmatter: head } = parseFrontmatter(text);
	if (head.status === "deprecated") return undefined;
	const covers = [head.applies_to].flat().flatMap((entry) => (typeof entry === "string" ? (parsePattern(entry) ?? []) : []));
	if (covers.length === 0) return undefined;
	return { title: oneLine(typeof head.title === "string" ? head.title : path), path, covers };
}

/**
 * Reads the pages of a vault that cover files, in path order. A second call reads only files that changed.
 * It fails only when the vault itself cannot be listed; a page it cannot read is left out.
 */
export function pageReader(vault: string): () => Promise<Page[]> {
	let before = new Map<string, { stamp: string; page: Page | undefined }>();

	async function list(dir: string, simple: boolean): Promise<string[]> {
		const out: string[] = [];
		for (const entry of await readdir(join(vault, dir), { withFileTypes: true })) {
			const path = dir ? dir + "/" + entry.name : entry.name;
			if (entry.isDirectory()) {
				if (!entry.name.startsWith(".") && !SKIP.has(entry.name)) out.push(...(await list(path, simple).catch(() => [])));
			} else if (entry.isFile() && path.endsWith(".md") && (simple || !GENERATED.test(path))) out.push(path);
		}
		return out;
	}

	return async () => {
		const simple = SIMPLE.test(await readFile(join(vault, "wiki.yaml"), "utf8").catch(() => ""));
		const files = (await list("", simple)).sort();
		const now: typeof before = new Map();
		const queue = files.values();
		const work = async () => {
			for (const path of queue) {
				try {
					const { size, mtimeMs } = await stat(join(vault, path));
					const stamp = size + ":" + mtimeMs;
					const old = before.get(path);
					now.set(path, old?.stamp === stamp ? old : { stamp, page: readPage(path, await readFile(join(vault, path), "utf8")) });
				} catch {
					// `wiki check` reports a broken page; here it only has no pointer.
				}
			}
		};
		await Promise.all(Array.from({ length: AT_ONCE }, work));
		before = now;
		return files.flatMap((path) => now.get(path)?.page ?? []);
	};
}
