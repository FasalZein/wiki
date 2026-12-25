// Runs the real pi command with only this extension, codemode and a scripted model.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const base = realpathSync(mkdtempSync(join(tmpdir(), "wiki-pointer-")));
after(() => rmSync(base, { recursive: true, force: true }));

function put(path: string, text: string): string {
	const file = join(base, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
	return file;
}
const page = (title: string, more: string) => `---\ntype: Topic\ntitle: ${title}\nstatus: stable\n${more}\n---\nText\n`;

put("vault/projects/demo/locks.md", page("Locks", 'applies_to: ["demo:src/locks/**"]'));
put("vault/projects/demo/build.md", page("Build", "applies_to:\n  - demo:build.ts"));
put("vault/projects/demo/old.md", page("Old", 'applies_to: ["demo:**"]').replace("stable", "deprecated"));
put("vault/archive/demo/older.md", page("Older", 'applies_to: ["demo:**"]'));
put("vault/inbox/2026-12-25-new.md", page("New", 'applies_to: ["demo:**"]'));
put("vault/projects/demo/broken.md", "---\ntitle: [\napplies_to: [demo:**\n---\n");
put("vault/projects/demo/refused.md", page("Refused", 'applies_to: ["demo:{a,b}", "src/**", 7]'));

// The folder has another name than the repository, and there is a linked worktree of it.
const repo = join(base, "checkout-2");
const tree = join(base, "tree");
for (const file of ["src/locks/a.ts", "src/locks/b.ts", "build.ts", "other.ts"]) put("checkout-2/" + file, "const x = 1;\n");
const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { stdio: "pipe" });
git("init", "-q");
git("remote", "add", "origin", "git@github.com:owner/demo.git");
git("add", ".");
git("commit", "-qm", "x");
git("worktree", "add", "-q", tree);

let runs = 0;
type Step = [tool: string, args: Record<string, unknown>];

/** Runs the calls in a new Pi session, or in the one of `sessions`, and returns the text of each result. */
function session(steps: Step[], vault = join(base, "vault"), sessions = join(base, "sessions-" + ++runs), config = join(base, "no-config")): string[] {
	const env: NodeJS.ProcessEnv = { ...process.env, WIKI_VAULT: vault, XDG_CONFIG_HOME: config, POINTER_SCRIPT: JSON.stringify(steps), PI_OFFLINE: "1" };
	for (const name of Object.keys(env)) if (name.startsWith("PI_SUBAGENT")) delete env[name];
	const seen = lines(sessions).length;
	const run = spawnSync("pi", ["-p", "--agent-dir", join(base, "agent"), "--session-dir", sessions, "--continue",
		"-ne", "-ns", "-np", "-nc", "--no-themes", "-e", "builtin:codemode", "-e", here("../index.ts"), "-e", here("scripted-model.ts"),
		"--tools", "read,edit,write,bash,codemode", "--model", "scripted/script", "go"],
		{ cwd: repo, env, encoding: "utf8", timeout: 120_000 });
	assert.equal(run.status, 0, run.stderr);
	assert.equal(run.stdout.trim(), "done");
	assert.equal(run.stderr, "", "the extension adds no message");
	const results = lines(sessions).slice(seen).filter((entry) => entry.message?.role === "toolResult");
	assert.equal(results.length, steps.length);
	return results.map((entry) => entry.message.content.map((block: { text?: string }) => block.text ?? "").join("\n"));
}
function lines(sessions: string) {
	let files: string[] = [];
	try { files = readdirSync(sessions, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".jsonl")); } catch {}
	assert.ok(files.length <= 1);
	return files.flatMap((name) => readFileSync(join(sessions, name), "utf8").trim().split("\n").map((line) => JSON.parse(line)));
}
const pointers = (text: string) => text.split("\n").filter((line) => line.startsWith("Wiki page: "));

const LOCKS = "Wiki page: Locks (projects/demo/locks.md)";
const BUILD = "Wiki page: Build (projects/demo/build.md)";

test("a covered file gets one line, once per session, also after a resume", () => {
	const sessions = join(base, "resumed");
	const got = session([
		["read", { path: "other.ts" }],
		["read", { path: "src/locks/missing.ts" }],
		["read", { path: "src/locks/a.ts" }],
		["read", { path: "src/locks/b.ts" }],
		["edit", { path: join(repo, "build.ts"), edits: [{ oldText: "1", newText: "2" }] }],
	], undefined, sessions).map(pointers);
	assert.deepEqual(got, [[], [], [LOCKS], [], [BUILD]]);
	assert.deepEqual(session([["read", { path: "src/locks/a.ts" }]], undefined, sessions).map(pointers), [[]]);
});

test("a script reads the file unchanged, and the model gets the lines after the script's output", () => {
	const code = `
		const [a, b] = await Promise.all([tools.read({ path: "src/locks/a.ts" }), tools.read({ path: "src/locks/b.ts" })]);
		await tools.write({ path: "build.ts", content: a });
		return { same: a === b, a };`;
	const got = session([["codemode", { code }], ["codemode", { code }], ["codemode", { code: "return 1" }]]);
	assert.deepEqual(got.map(pointers), [[BUILD, LOCKS], [], []]);
	assert.match(got[0] ?? "", /"same":true,"a":"const x = 1;\\n"/);
	assert.equal(readFileSync(join(repo, "build.ts"), "utf8"), "const x = 1;\n");
});

test("a file in a linked worktree counts as a file of its repository", () => {
	assert.deepEqual(session([["read", { path: join(tree, "src/locks/a.ts") }]]).map(pointers), [[LOCKS]]);
});

test("without WIKI_VAULT the default wiki counts, and a wrong file changes nothing", () => {
	const seen = (vault: string, config: string) => session([["read", { path: "src/locks/a.ts" }]], vault, undefined, join(base, config)).map(pointers);
	put("config/wiki/vault", "\uFEFF" + join(base, "vault") + "\r\n");
	put("config-2/wiki/vault", join(base, "vault") + "\nmore\n");
	put("config-3/wiki/vault", "vault\n");
	assert.deepEqual(seen("", "config"), [[LOCKS]]);
	assert.deepEqual(seen(join(base, "none"), "config"), [[]]);
	for (const config of ["config-2", "config-3"]) assert.deepEqual(seen("", config), [[]]);
});

test("a user's note with the name of a list counts with the simple rules only, as in the program", () => {
	for (const [rules, want] of [["simple", ["Wiki page: Start (index.md)"]], ["strict", []]] as const) {
		put(rules + "/wiki.yaml", "# The rules.\nrules: " + rules + "\n");
		put(rules + "/index.md", page("Start", 'applies_to: ["demo:other.ts"]'));
		assert.deepEqual(session([["read", { path: "other.ts" }]], join(base, rules)).map(pointers), [want]);
	}
});

test("a missing or damaged vault changes nothing", () => {
	const file = put("not-a-folder", "x");
	for (const vault of ["", join(base, "none"), file]) assert.deepEqual(session([["read", { path: "src/locks/a.ts" }]], vault).map(pointers), [[]]);
});
