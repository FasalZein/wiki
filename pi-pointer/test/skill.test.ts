// Runs every command of the skill and the wiki agent once with the built program, in a temporary vault.
// WIKI_PROGRAM=/tmp/wiki node --test test/skill.test.ts
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const program = process.env.WIKI_PROGRAM ?? "";
assert.ok(program, "Set WIKI_PROGRAM to the built program (program/README.md)");
const base = mkdtempSync(join(tmpdir(), "wiki-skill-"));
after(() => rmSync(base, { recursive: true, force: true }));
const vault = join(base, "vault");
mkdirSync(join(vault, "projects"), { recursive: true });
mkdirSync(join(base, "bin"));
copyFileSync(program, join(base, "bin/wiki"));
// The vault is a Git repository of its own, as the real one is.
for (const args of [["init", "-q"], ["config", "user.name", "test"], ["config", "user.email", "test@example.com"]]) execFileSync("git", ["-C", vault, ...args]);
const env = { ...process.env, WIKI_VAULT: vault, XDG_CACHE_HOME: join(base, "cache"), PATH: join(base, "bin") + ":" + process.env.PATH };
const today = new Date().toISOString().slice(0, 10);

function sh(command: string): string {
	const run = spawnSync("bash", ["-c", command], { cwd: base, env, encoding: "utf8" });
	assert.equal(run.status, 0, command + "\n" + run.stdout + run.stderr);
	return run.stdout;
}
const page = (type: string, title: string, body: string, more = "") =>
	`---\ntype: ${type}\ntitle: ${title}\ndescription: About ${title}\nstatus: stable\n${more}sources:\n  - resource: https://example.com\ngenerated: { by: agent/test, at: 2026-12-25T00:00:00Z }\n---\n${body}\n`;
function add(command: "write" | "suggest", path: string, text: string) {
	writeFileSync(join(base, "add.md"), text);
	sh(`wiki ${command} ${path} --file add.md`);
}
const digestOf = (path: string): string => JSON.parse(sh("wiki show " + path)).page.digest;
/** The lines of the `sh` blocks, and the first `markdown` block. */
function blocks(file: string) {
	const text = readFileSync(new URL("../../" + file, import.meta.url), "utf8");
	const of = (kind: string) => [...text.matchAll(new RegExp("```" + kind + "\n([^]*?)```", "g"))].map((m) => m[1] ?? "");
	return { commands: of("sh").flatMap((block) => block.trim().split("\n")), example: of("markdown")[0] ?? "" };
}

test("the commands and the example page of the skill work", () => {
	add("write", "projects/shop/shop.md", page("Project", "shop", "Hub. The child session is stored here."));
	add("write", "projects/shop/release.md", page("Topic", "Verify", "[Hub](shop.md)\n\n## When to use\n\nAlways.", 'applies_to: ["shop:src/**"]\n'));
	execFileSync("git", ["init", "-q", base]);
	execFileSync("git", ["-C", base, "remote", "add", "origin", "https://github.com/owner/shop.git"]);
	const { commands, example } = blocks("skills/wiki/SKILL.md");
	writeFileSync(join(base, "page.md"), example);
	assert.deepEqual(commands.map((line) => line.split(" ")[1]), ["find", "find", "show", "match", "suggest"]);
	const [find, , show, match, suggest] = commands.map(sh);
	assert.equal(JSON.parse(find ?? "").result.matches[0].path, "projects/shop/shop.md");
	assert.match(JSON.parse(show ?? "").page.markdown, /^## When to use/);
	assert.equal(match, "Verify (projects/shop/release.md)\n");
	assert.deepEqual(JSON.parse(suggest ?? "").written.warnings, []);

	// The way to change a page.
	sh("wiki show projects/shop/release.md | jq -r .page.markdown | sed 's/Always/Before a push/' > page.md");
	sh("wiki suggest projects/shop/release.md --file page.md --expect " + digestOf("projects/shop/release.md"));
	sh(`wiki accept inbox/${today}-release.md --expect ${digestOf(`inbox/${today}-release.md`)} --by wiki-agent`);
	assert.equal(JSON.parse(sh("wiki show projects/shop/release.md")).page.trust, "machine-confirmed");
	sh(`wiki reject inbox/${today}-build-needs-clang.md --reason "End of this test"`);
});

test("the commands of the wiki agent work, and a decision waits for the owner", () => {
	add("write", "projects/demo/demo.md", page("Project", "Demo", "Hub"));
	add("write", "projects/demo/locks.md", page("Topic", "Locks", "[Demo](demo.md) waits."));
	for (const name of ["build-needs-clang", "old-news"]) add("suggest", `projects/demo/${name}.md`, page("Lesson", name, "[Demo](demo.md) fact."));
	add("suggest", "projects/demo/choice.md", page("Decision", "Choice", "[Demo](demo.md) chose."));
	add("suggest", "personal/taste.md", page("Topic", "Taste", "Short text."));
	writeFileSync(join(base, "new.md"), page("Topic", "Locks", "[Demo](demo.md) waits 30 seconds."));
	const { commands } = blocks("examples/wiki-agent.md");
	assert.deepEqual(commands.map((line) => line.split(" ")[1]), ["accept", "reject", "write", "check"]);
	for (const command of commands) {
		const line = command.replace("2026-12-25", today).replace("/path/to/checkout", base);
		sh(line.includes("sha256:...") ? line.replace("sha256:...", digestOf(line.split(" ")[2] ?? "")) : line);
	}
	sh('ls "$WIKI_VAULT/inbox"');
	assert.equal(JSON.parse(sh("wiki clean")).clean.applied, false);
	for (const name of ["choice", "taste"]) {
		const refused = spawnSync("wiki", ["accept", `inbox/${today}-${name}.md`, "--expect", digestOf(`inbox/${today}-${name}.md`), "--by", "wiki-agent"], { cwd: base, env, encoding: "utf8" });
		assert.equal(JSON.parse(refused.stdout).error.code, "owner");
	}
	// Merge: the other page is replaced by the first.
	const old = JSON.parse(sh("wiki show projects/demo/build-needs-clang.md")).page;
	writeFileSync(join(base, "old.md"), old.markdown.replace("status: stable", "status: deprecated\nsuperseded_by: ./locks.md"));
	sh(`wiki write projects/demo/build-needs-clang.md --file old.md --expect ${old.digest}`);
	assert.equal(JSON.parse(sh("wiki clean")).clean.moves[0].path, "projects/demo/build-needs-clang.md");
});
