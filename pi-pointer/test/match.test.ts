// Compares match.ts with the built program. WIKI_PROGRAM names it: WIKI_PROGRAM=/tmp/wiki node --test test/match.test.ts
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { promisify } from "node:util";
import { parsePattern, pathFits, repoFinder } from "../match.ts";

const program = process.env.WIKI_PROGRAM ?? "";
assert.ok(program, "Set WIKI_PROGRAM to the built program (program/README.md)");
const base = realpathSync(mkdtempSync(join(tmpdir(), "wiki-match-")));
after(() => rmSync(base, { recursive: true, force: true }));
const vault = join(base, "vault");
const env = { ...process.env, WIKI_VAULT: vault, XDG_CACHE_HOME: join(base, "cache") };

// A small alphabet, so that patterns and paths meet often. The seed makes a failure repeatable.
let seed = 20261225;
const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const pick = <T>(from: readonly T[]) => from[below(from.length)] as T;
const word = (letters: string) => Array.from({ length: 1 + below(3) }, () => pick([...letters])).join("");
const path = (part: () => string) => Array.from({ length: 1 + below(4) }, part).join("/");

test("the same pages cover the same files as in the program", async () => {
	const patterns = ["**", "a/**", "a/**/", "**/a", "a/", "a//b", "/a", " a", "a{b}", "a[b]", "!a", "a\\b", "", "**/**/b", "a/**/**"];
	while (patterns.length < 600) patterns.push(path(() => (below(4) === 0 ? "**" : word("ab*?"))) + pick(["", "", "/"]));
	mkdirSync(join(vault, "projects/demo"), { recursive: true });
	patterns.forEach((pattern, i) => writeFileSync(join(vault, "projects/demo/p" + i + ".md"),
		`---\ntype: Topic\ntitle: P${i}\nstatus: stable\napplies_to: [${JSON.stringify("demo:" + pattern)}]\n---\nx\n`));
	const files = ["a", "a/b", "a/a/b", "b/a"];
	while (files.length < 80) files.push(path(() => word("ab")));
	const run = promisify(execFile);
	let hits = 0;
	for (const file of files) {
		const { stdout } = await run(program, ["match", "demo:" + file], { env });
		const theirs = [...stdout.matchAll(/^P(\d+) /gm)].map((m) => Number(m[1])).sort((a, b) => a - b);
		const ours = patterns.flatMap((pattern, i) => {
			const parsed = parsePattern("demo:" + pattern);
			return parsed && pathFits(parsed.path, file) ? [i] : [];
		});
		assert.deepEqual(ours, theirs, file);
		hits += ours.length;
	}
	assert.ok(hits > 1000 && hits < files.length * patterns.length / 2, "the cases must hold matches and misses: " + hits);
});

test("a file has the same repository name as in the program", () => {
	const git = (dir: string, ...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe" });
	const origins = ["git@github.com:owner/one.git", "https://github.com/owner/two", "https://example.com/three/", undefined];
	const repoOf = repoFinder();
	origins.forEach((origin, i) => {
		const repo = join(base, "folder" + i);
		const tree = join(base, "tree" + i);
		mkdirSync(join(repo, "src"), { recursive: true });
		git(repo, "init", "-q");
		if (origin) git(repo, "remote", "add", "origin", origin);
		git(repo, "commit", "-q", "--allow-empty", "-m", "x");
		git(repo, "worktree", "add", "-q", tree);
		for (const root of [repo, tree]) for (const name of ["src/a.ts", "src/deep/b.ts", "c.ts"]) {
			const found = repoOf(join(root, name));
			assert.equal(found?.path, name);
			writeFileSync(join(vault, "projects/demo/name.md"), `---\ntype: Topic\ntitle: Name\nstatus: stable\napplies_to: ["${found.repo}:${name}"]\n---\n${root}\n`);
			assert.equal(execFileSync(program, ["match", join(root, name)], { env, encoding: "utf8" }), "Name (projects/demo/name.md)\n", root + " " + found.repo);
		}
	});
	for (const name of ["outside.ts", "outside.ts", "deep/er/outside.ts", "deep/outside.ts"]) assert.equal(repoOf(join(base, name)), undefined);
});
