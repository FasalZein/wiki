// The rules of `wiki match` (program/match.blood). test/match.test.ts compares the two.
import { readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** A file, or a pattern for files, in a repository. */
export interface RepoPath {
	repo: string;
	path: string;
}

/** Splits `repository:path`. Undefined when a part is missing or the pattern has a form the program refuses. */
export function parsePattern(text: string): RepoPath | undefined {
	const at = text.indexOf(":");
	if (at < 1) return undefined;
	const path = text.slice(at + 1);
	if (path === "" || /^[/ ]|[{[!\\]/.test(path)) return undefined;
	return { repo: text.slice(0, at), path };
}

/** One path segment against a pattern with `*` and `?`. No regular expression: a bad pattern must not be slow. */
function segmentFits(pattern: string, name: string): boolean {
	let p = 0;
	let n = 0;
	let star = -1;
	let mark = 0;
	while (n < name.length) {
		if (pattern[p] === "*") {
			star = p++;
			mark = n;
		} else if (p < pattern.length && (pattern[p] === "?" || pattern[p] === name[n])) {
			p++;
			n++;
		} else if (star >= 0) {
			n = ++mark;
			p = star + 1;
		} else return false;
	}
	while (pattern[p] === "*") p++;
	return p === pattern.length;
}

/** `**` stands for any number of folders, also none. A pattern that names a folder covers everything in it. */
export function pathFits(pattern: string, path: string): boolean {
	const want = pattern.split("/");
	if (want.at(-1) === "") want.pop();
	const have = path.split("/");
	// reach[k]: the pattern parts so far can end after k path parts.
	let reach = [true, ...have.map(() => false)];
	for (const [i, part] of want.entries()) {
		if (part === "**") {
			// At the end of a pattern, `src/**` means what is inside `src`, not a file named `src`.
			const inside = i === want.length - 1;
			const first = reach.indexOf(true);
			reach = reach.map((_, k) => first >= 0 && (inside ? k > first : k >= first));
		} else {
			reach = reach.map((_, k) => k > 0 && reach[k - 1] === true && segmentFits(part, have[k - 1] ?? ""));
		}
	}
	return reach.includes(true, 1);
}

function read(file: string): string | undefined {
	try {
		return readFileSync(file, "utf8");
	} catch {
		return undefined;
	}
}

/** The last part of the `origin` address, so it is the same in a worktree; without one, the main checkout's folder. */
function repoName(root: string, link: string | undefined): string {
	let home = join(root, ".git");
	if (link?.startsWith("gitdir: ")) {
		home = resolve(root, link.slice(8).trim());
		const at = home.indexOf("/.git/worktrees/");
		if (at >= 0) home = home.slice(0, at) + "/.git";
	}
	let origin = false;
	for (const raw of (read(join(home, "config")) ?? "").split("\n")) {
		const line = raw.trim();
		if (line.startsWith("[")) origin = line === '[remote "origin"]';
		else if (origin && line.startsWith("url")) {
			const name = line.slice(line.lastIndexOf("/") + 1).replace(/\.git$/, "");
			if (name) return name;
		}
	}
	return basename(home) === ".git" ? basename(dirname(home)) : basename(root);
}

/** Finds the repository of a file. It remembers every folder, also one outside a repository, and so never sees a later change. */
export function repoFinder(): (file: string) => RepoPath | undefined {
	const known = new Map<string, { root: string; repo: string } | undefined>();
	return (file) => {
		const passed: string[] = [];
		for (let dir = dirname(file); ; dir = dirname(dir)) {
			let found = known.get(dir);
			if (!known.has(dir)) {
				passed.push(dir);
				// A linked worktree has a `.git` file, a main checkout a `.git` folder with a HEAD.
				const link = read(join(dir, ".git"));
				if (link !== undefined || read(join(dir, ".git/HEAD")) !== undefined) found = { root: dir, repo: repoName(dir, link) };
			}
			if (!found && !known.has(dir) && dir !== dirname(dir)) continue;
			for (const p of passed) known.set(p, found);
			return found && { repo: found.repo, path: file.slice(found.root === "/" ? 1 : found.root.length + 1) };
		}
	};
}
