// Runs every command of the skill and of the wiki agent with the built program, each test in a home folder of its own.
// WIKI_PROGRAM=/tmp/wiki node --test test/skill.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const program = process.env.WIKI_PROGRAM ?? "";
assert.ok(program, "Set WIKI_PROGRAM to the built program (program/README.md)");
const base = mkdtempSync(join(tmpdir(), "wiki-skill-"));
after(() => rmSync(base, { recursive: true, force: true }));
mkdirSync(join(base, "bin"));
copyFileSync(program, join(base, "bin/wiki"));

const FILES = ["skills/wiki/SKILL.md", "skills/wiki/setup.md", "skills/wiki/capture.md", "skills/wiki/keep.md", "examples/wiki-agent.md"];
const texts = FILES.map((file) => readFileSync(new URL("../../" + file, import.meta.url), "utf8"));
/** Every command in the texts: the lines of the `sh` blocks, and code in a sentence that starts with wiki or git. */
const written = new Set(texts.flatMap((text) => {
	const blocks = [...text.matchAll(/```sh\n([^]*?)```/g)].flatMap((m) => (m[1] ?? "").replaceAll(/\\\n\s*/g, "").trim().split("\n"));
	const inline = [...text.replaceAll(/```[^]*?```/g, "").matchAll(/`((?:wiki|git) [^`]+)`/g)].map((m) => m[1] ?? "");
	return [...blocks, ...inline];
}));
const ran = new Set<string>();

class Home {
	dir: string;
	constructor(name: string) {
		this.dir = join(base, name);
		mkdirSync(this.dir);
		this.put(".gitconfig", "[user]\n\tname = Anna\n\temail = anna@example.com\n[init]\n\tdefaultBranch = main\n");
		// Never the program that is installed on this computer.
		assert.equal(this.sh("command -v wiki"), join(base, "bin/wiki") + "\n");
	}
	put(path: string, text: string) {
		mkdirSync(dirname(join(this.dir, path)), { recursive: true });
		writeFileSync(join(this.dir, path), text);
	}
	read(path: string) { return readFileSync(join(this.dir, path), "utf8"); }
	try(command: string, input = "", cwd = "") {
		const env = { ...process.env, HOME: this.dir, USER: "anna", PATH: join(base, "bin") + ":" + process.env.PATH };
		for (const name of ["WIKI_VAULT", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete (env as NodeJS.ProcessEnv)[name];
		const run = spawnSync("bash", ["-c", command], { cwd: join(this.dir, cwd), env, input, encoding: "utf8" });
		return { status: run.status, text: run.stdout + run.stderr };
	}
	sh(command: string, input = "", cwd = "") {
		const run = this.try(command, input, cwd);
		assert.equal(run.status, 0, command + "\n" + run.text);
		return run.text;
	}
	json(command: string, input = "") { return JSON.parse(this.sh(command, input)); }
	/** The code of a refusal. */
	refused(command: string, input = ""): string { return JSON.parse(this.try(command, input).text).error.code; }
	/** Runs a command as it stands in the texts, with real values for what it leaves open. */
	doc(command: string, values: Record<string, string> = {}, input = "", cwd = "") {
		assert.ok(written.has(command), "No text has this command: " + command);
		ran.add(command);
		let line = command;
		for (const [from, to] of Object.entries(values)) {
			assert.ok(line.includes(from), from + " is not in " + command);
			line = line.replace(from, () => to);
		}
		return this.sh(line, input, cwd);
	}
	show(path: string) { return this.json("wiki show " + path).page; }
	digest(path: string): string { return this.show(path).digest; }
	/** Stores a topic, a lesson and so on with `wiki new`, and returns its path. */
	page(title: string, more = "", text = "Text of " + title): string {
		return this.json(`wiki new "${title}" --about "About ${title}" --source https://example.com --by agent/test --file - ${more}`, text).written.path;
	}
	problems() { return JSON.parse(this.try("wiki check").text).report.problems as { path: string; rule: string; level: string }[]; }
}
function strict(name: string) {
	const h = new Home(name);
	h.sh("wiki init notes");
	h.page("Shop", "--type Project --name shop");
	return h;
}
const body = (markdown: string) => markdown.replace(/^---\n[^]*?\n---\n/, "");
const NEW = [...written].find((c) => c.startsWith("wiki new \"The build")) ?? "";
const YES = 'wiki accept inbox/2026-12-25-use-trains.md --expect sha256:... --owner-said "yes, take the train" --by agent/NAME';

test("recall and remember", () => {
	const h = strict("remember");
	h.page("Release", "--project shop", "The shop build fails without Clang.");
	assert.equal(JSON.parse(h.doc('wiki find "shop build fails"')).result.matches[0].path, "projects/shop/release.md");
	assert.equal(JSON.parse(h.doc("wiki show projects/shop/release.md")).page.trust, "unverified");
	assert.match(h.doc("wiki help COMMAND", { COMMAND: "accept" }), /--owner-said/);

	// A page of its own idea waits, and one that the user asked for is live.
	const idea = h.json(NEW + " --suggest").written;
	assert.deepEqual([idea.path.startsWith("inbox/"), idea.warnings], [true, []]);
	const found = h.json('wiki find "unknown flag"').result;
	assert.equal(found.left_out.inbox, 1);
	assert.equal(h.json('wiki find "unknown flag" --inbox').result.matches[0].path, idea.path);
	const live = JSON.parse(h.doc(NEW)).written;
	assert.deepEqual([live.path, live.trust, live.warnings], ["projects/shop/the-build-needs-clang-16.md", "unverified", []]);
	assert.match(h.show(live.path).markdown, /generated: \{ by: "agent\/NAME"/);
	assert.equal(h.refused(NEW.replace("Install 16", "Install 17")), "conflict");
	assert.equal(h.refused('wiki new "X" --about "Y" --text "Z" --project gone --source https://example.com --by agent/NAME'), "not_found");

	// A correction without the header keeps the header.
	h.page("Ovens", "--asked-as heat");
	const old = h.digest("topics/ovens.md"), correct = "wiki write topics/ovens.md --file - --expect sha256:... --by agent/NAME";
	assert.deepEqual(JSON.parse(h.doc(correct, { "sha256:...": old }, "New text.\n")).written.warnings, []);
	const page = h.show("topics/ovens.md");
	assert.equal(body(page.markdown), "New text.\n");
	assert.match(page.markdown, /title: "Ovens"[^]*asked_as: \["heat"\]/);
	assert.equal(h.refused(correct.replace("sha256:...", old), "Another text.\n"), "conflict");
	// The text of a page in a project needs its link to the project.
	const lost = h.json(`wiki write ${live.path} --file - --expect ${h.digest(live.path)} --by agent/NAME`, "Text.\n").written;
	assert.deepEqual(lost.warnings.map((w: { rule: string }) => w.rule), ["link.hub"]);
});

test("a decision, a personal page and an approved page become live only with the user's yes", () => {
	const h = strict("yes");
	const wait = h.json('wiki new "Use trains" --type Decision --about "How we travel" --text "By train." --source person:anna --suggest --by agent/NAME').written;
	const taste = h.page("Tea", "--personal --suggest");
	for (const path of [wait.path, taste]) assert.equal(h.refused(`wiki accept ${path} --expect ${h.digest(path)} --by agent/NAME`), "owner");
	assert.deepEqual(h.json("wiki inbox").suggestions.map((s: { needs_owner: boolean }) => s.needs_owner), [true, true]);
	const values = (path: string, digest: string) => ({ "inbox/2026-12-25-use-trains.md": path, "sha256:...": digest });
	assert.equal(h.refused(YES.replace("inbox/2026-12-25-use-trains.md", wait.path).replace("sha256:...", "sha256:0")), "conflict");
	const done = JSON.parse(h.doc(YES, values(wait.path, wait.digest))).written;
	assert.deepEqual([done.path, done.trust, done.status], ["topics/use-trains.md", "owner-said", "stable"]);
	const { verified } = h.show(done.path);
	assert.deepEqual([verified.by, verified.via, verified.said], ["human:owner", "agent/NAME", "yes, take the train"]);
	assert.match(h.sh("git -C notes log -1 --format=%B"), /agent\/NAME/);
	assert.equal(JSON.parse(h.doc(YES, values(taste, h.digest(taste)))).written.path, "personal/tea.md");

	const change = `--file - --expect ${done.digest} --by agent/NAME`;
	assert.equal(h.refused("wiki write topics/use-trains.md " + change, "By bus."), "owner");
	const next = h.json("wiki suggest topics/use-trains.md " + change, "By bus.").written;
	assert.match(h.show("topics/use-trains.md").markdown, /By train/);
	h.doc(YES, values(next.path, next.digest));
	assert.match(h.show("topics/use-trains.md").markdown, /By bus/);
});

test("a new wiki, a folder of notes with [[links]], a copy, and the skill", () => {
	const h = new Home("setup");
	assert.match(h.doc("wiki version"), /^wiki /);
	assert.equal(h.refused("wiki find x"), "usage");
	assert.deepEqual([h.doc("git config --global user.name"), h.doc("git config --global user.email")].map((s) => s.trim()), ["Anna", "anna@example.com"]);
	const first = JSON.parse(h.doc("wiki init DIR", { DIR: "notes" })).started;
	assert.deepEqual([first.rules, first.default.written, first.warnings], ["strict", true, []]);

	const start = "Read [[Bread]], [[Ghost]] and [[Twin]].\n", bread = "# Bread\nBake for 35 minutes.\n";
	h.put("old/Start.md", start);
	h.put("old/Ideas/Bread.md", bread);
	for (const dir of ["a", "b"]) h.put(`old/${dir}/Twin.md`, "x\n");
	h.put("old/Archive/Past.md", "x\n");
	h.put("old/.env", "x\n");
	h.put("old/.obsidian/workspace.json", "{}");
	const old = h.json("wiki init old").started;
	assert.deepEqual([old.rules, old.default.vault === first.vault], ["simple", true]);
	assert.deepEqual([...old.created, ...old.generated].sort(), [".gitattributes", ".gitignore", "index.md", "runbooks.md", "wiki.yaml"]);
	// Only a computer that takes capital and small letters for the same warns here.
	if (existsSync(join(h.dir, "old/archive"))) assert.deepEqual(old.warnings.map((w: { rule: string }) => w.rule), ["path.case"]);
	assert.deepEqual([h.read("old/Start.md"), h.read("old/Ideas/Bread.md")], [start, bread]);
	assert.equal(JSON.parse(h.doc("wiki init DIR --default", { DIR: "old" })).started.default.vault, old.vault);

	const status = h.doc("git -C DIR status -s -uall", { DIR: "old" });
	for (const file of [".env", "Start.md", "Ideas/Bread.md"]) assert.match(status, new RegExp("\\?\\? " + file));
	rmSync(join(h.dir, "old/.env"));
	h.doc("git -C DIR add -A", { DIR: "old" });
	h.doc('git -C DIR commit -m "My notes"', { DIR: "old" });
	const kept = h.sh("git -C old ls-files");
	assert.match(kept, /Ideas\/Bread\.md/);
	assert.doesNotMatch(kept, /workspace|index\.md/);

	const report = JSON.parse(h.doc("wiki check")).report;
	assert.deepEqual([report.errors, report.problems.filter((p: { rule: string }) => p.rule.startsWith("link.")).map((p: { rule: string }) => p.rule)], [0, ["link.missing", "link.unclear"]]);
	h.json(`wiki write Start.md --file - --expect ${h.digest("Start.md")} --by agent/NAME`, "Read [[Bread]] and [[a/Twin]].\n");
	assert.deepEqual(h.problems().filter((p) => p.rule.startsWith("link.")), []);
	assert.deepEqual(h.show("Ideas/Bread.md").backlinks.map((l: { path: string }) => l.path), ["Start.md"]);

	assert.equal(h.json('wiki find "oven"').result.total, 0);
	h.doc('wiki write Ideas/Bread.md --expect sha256:... --asked-as "how long to bake" --asked-as "oven time" --by agent/NAME', { "sha256:...": h.digest("Ideas/Bread.md") });
	assert.equal(h.json('wiki find "oven"').result.matches[0].path, "Ideas/Bread.md");
	assert.equal(body(h.read("old/Ideas/Bread.md")), bread);
	h.json(`wiki write Ideas/Bread.md --asked-as "crust" --expect ${h.digest("Ideas/Bread.md")} --by agent/NAME`);
	assert.equal(h.json('wiki find "oven"').result.total, 0);

	// A clone is a wiki already.
	h.sh("git clone -q old copy");
	assert.equal(h.refused("wiki init copy"), "exists");
	h.sh("wiki init copy --default");
	h.doc("git pull --no-rebase --no-edit", {}, "", "copy");
	assert.deepEqual(JSON.parse(h.doc("wiki index")).generated, ["index.md", "runbooks.md"]);

	h.sh("git init -q outer && mkdir outer/in");
	assert.deepEqual(h.json("wiki init outer/in").started.warnings.map((w: { rule: string }) => w.rule), ["git.none"]);

	assert.deepEqual(JSON.parse(h.doc("wiki skill --install")).installed.map((p: { state: string }) => p.state), ["new", "new"]);
	assert.equal(h.read(".claude/skills/wiki/keep.md"), h.read(".agents/skills/wiki/keep.md"));
	h.put(".claude/skills/wiki/keep.md", "mine");
	assert.equal(h.refused("wiki skill --install"), "exists");
	h.sh("wiki skill --install --replace");
	assert.equal(h.doc("wiki skill keep.md"), h.read(".claude/skills/wiki/keep.md"));
	assert.equal(h.doc("wiki skill"), h.read(".claude/skills/wiki/SKILL.md"));
});

const HEADINGS = ["When to use", "Before you start", "Steps", "Check", "If it fails", "Undo"];

test("a source, a runbook and a page about code", () => {
	const h = strict("capture");
	const source = h.page("Oven manual", "--type Source");
	assert.equal(source, "sources/oven-manual.md");
	assert.deepEqual(h.json(`wiki new "Heat" --about "Heat of it" --text "230 degrees" --source /${source} --by agent/NAME`).written.warnings, []);

	h.sh("git init -q code && git -C code remote add origin https://github.com/owner/shop.git");
	const steps = "Part of [Shop](shop.md).\n\n" + HEADINGS.map((x) => `## ${x}\n\nDo it.\n`).join("\n");
	assert.equal(h.refused('wiki new "Bad" --type Runbook --about "No headings" --text "Do it." --source person:anna --by agent/NAME'), "invalid");
	const run = h.page("Release", '--type Runbook --project shop --applies-to "shop:src/build/**"', steps.replace(/^.*\n\n/, ""));
	assert.equal(h.show(run).status, "draft");
	h.put("code/src/build/a.ts", "1");
	assert.equal(h.doc("wiki match FILE", { FILE: "code/src/build/a.ts" }), "Release (projects/shop/release.md)\n");
	assert.equal(h.sh("wiki match code/other.ts"), "");

	const RAN = 'wiki accept inbox/2026-12-25-release.md --expect sha256:... --by agent/NAME --ran "all steps, on the test server"';
	const again = () => h.json(`wiki suggest ${run} --file - --expect ${h.digest(run)} --by agent/NAME`, steps).written;
	const plain = again();
	assert.equal(h.json(`wiki accept ${plain.path} --expect ${plain.digest} --by agent/NAME`).written.status, "draft");
	const one = again();
	const done = JSON.parse(h.doc(RAN, { "inbox/2026-12-25-release.md": one.path, "sha256:...": one.digest })).written;
	assert.deepEqual([done.status, done.trust], ["stable", "machine-confirmed"]);

	// Code that changes after the check gives a warning, until the page is checked again.
	h.sh("sleep 1.1 && git -C code add . && git -C code commit -qm later && sleep 1.1");
	const names = (text: string) => JSON.parse(text).report.problems.map((p: { rule: string }) => p.rule);
	assert.ok(names(h.doc("wiki check --repo shop=CHECKOUT", { CHECKOUT: "code" })).includes("code.changed"));
	assert.match(JSON.parse(h.doc("wiki check --repo shop=/path/to/checkout", { "/path/to/checkout": "gone" })).report.skipped.join(), /git failed/);
	assert.match(h.json("wiki check").report.skipped.join(), /--repo shop/);
	const last = again();
	h.json(`wiki accept ${last.path} --expect ${last.digest} --by agent/NAME --ran "all steps"`);
	assert.ok(!names(h.sh("wiki check --repo shop=code")).includes("code.changed"));
	const changed = h.json(`wiki write ${run} --file - --expect ${h.digest(run)} --by agent/NAME`, steps.replace("Do it", "Do this")).written;
	assert.deepEqual([changed.status, changed.warnings.map((w: { rule: string }) => w.rule)], ["draft", ["runbook.not_run"]]);
});

test("the inbox: accept, reject and a page that changed since", () => {
	const h = strict("inbox");
	const good = h.page("Clang", "--type Lesson --suggest"), bad = h.page("Old news", "--suggest");
	const waits = JSON.parse(h.doc("wiki inbox")).suggestions;
	assert.deepEqual(waits.map((s: { path: string; change: string; needs_owner: boolean }) => [s.path, s.change, s.needs_owner]), [[good, "new", false], [bad, "new", false]]);
	const done = JSON.parse(h.doc("wiki accept inbox/2026-12-25-clang.md --expect sha256:... --by agent/NAME", { "inbox/2026-12-25-clang.md": good, "sha256:...": h.digest(good) })).written;
	assert.deepEqual([done.path, done.trust], ["topics/clang.md", "machine-confirmed"]);
	const gone = JSON.parse(h.doc('wiki reject inbox/2026-12-25-old-news.md --expect sha256:... --reason "Same as projects/shop/build.md" --by agent/NAME', { "inbox/2026-12-25-old-news.md": bad, "sha256:...": h.digest(bad) })).written;
	assert.match(h.read("notes/" + gone.path), /reason: "Same as projects\/shop\/build\.md"/);

	const late = h.json(`wiki suggest topics/clang.md --file - --expect ${done.digest} --by agent/NAME`, "One.").written;
	h.json(`wiki write topics/clang.md --file - --expect ${done.digest} --by agent/NAME`, "Two.");
	assert.equal(h.json("wiki inbox").suggestions[0].change, "outdated");
	assert.equal(h.refused(`wiki accept ${late.path} --expect ${late.digest} --by agent/NAME`), "conflict");
});

test("move, merge, retire and tidy", () => {
	const h = strict("move");
	h.page("Ovens", "", "See [Shop](../projects/shop/shop.md).");
	h.page("Bread", "", "See [the oven](ovens.md#heat).");
	const MOVE = "wiki move topics/ovens.md topics/bakery-ovens.md --expect sha256:... --by agent/NAME";
	const moved = JSON.parse(h.doc(MOVE, { "sha256:...": h.digest("topics/ovens.md") })).written;
	assert.deepEqual([moved.path, moved.pages], ["topics/bakery-ovens.md", ["topics/bread.md"]]);
	assert.match(h.show("topics/bread.md").markdown, /\[the oven\]\(bakery-ovens\.md#heat\)/);
	assert.ok(!existsSync(join(h.dir, "notes/topics/ovens.md")));
	h.page("Loose");
	const into = h.json(`wiki move topics/loose.md projects/shop/loose.md --expect ${h.digest("topics/loose.md")} --by agent/NAME`).written;
	assert.deepEqual(into.warnings.map((w: { rule: string }) => w.rule), ["link.hub"]);

	// The other page goes: its header names the page that replaces it, and a page that others link to stays.
	const RETIRE = "wiki write topics/ovens.md --superseded-by topics/bread.md --expect sha256:... --by agent/NAME";
	h.doc(RETIRE, { "topics/ovens.md": "topics/bakery-ovens.md", "sha256:...": h.digest("topics/bakery-ovens.md") });
	const old = h.show("topics/bakery-ovens.md");
	assert.deepEqual([old.status, old.superseded_by, old.title], ["deprecated", "topics/bread.md", "Ovens"]);
	assert.equal(h.json('wiki find "ovens"').result.left_out.deprecated, 1);
	assert.match(JSON.parse(h.doc("wiki clean")).clean.moves[0].blocked, /topics\/bread\.md/);
	h.json(`wiki write topics/bread.md --file - --expect ${h.digest("topics/bread.md")} --by agent/NAME`, "Bake it.");
	const clean = JSON.parse(h.doc("wiki clean")).clean;
	assert.deepEqual([clean.applied, clean.moves[0].path, clean.moves[0].blocked], [false, "topics/bakery-ovens.md", ""]);
	h.page("Last");
	h.doc("wiki write PATH --status deprecated", { PATH: "topics/last.md --by agent/NAME --expect " + h.digest("topics/last.md") });
	assert.deepEqual(JSON.parse(h.doc("wiki clean --apply")).clean.moves.map((m: { moved: boolean }) => m.moved), [true, true]);
	assert.ok(existsSync(join(h.dir, "notes/archive/topics/bakery-ovens.md")));

	// A page that the user approved goes only with a yes.
	const wait = h.page("Trains", "--type Decision --suggest");
	h.json(`wiki accept ${wait} --expect ${h.digest(wait)} --owner-said "yes" --by agent/NAME`);
	const how = `topics/trains.md --superseded-by topics/bread.md --expect ${h.digest("topics/trains.md")} --by agent/NAME`;
	assert.equal(h.refused("wiki write " + how), "owner");
	const next = h.json("wiki suggest " + how).written;
	assert.equal(h.json(`wiki accept ${next.path} --expect ${next.digest} --owner-said "yes" --by agent/NAME`).written.status, "deprecated");
});

test("a damaged header and an open merge", () => {
	const h = strict("repair");
	const path = h.page("Ovens"), good = h.show(path).markdown;
	const repair = () => {
		assert.equal(h.refused(`wiki write ${path} --file - --expect ${h.digest(path)} --by agent/NAME`, good), "owner");
		return h.json(`wiki suggest ${path} --file - --expect ${h.digest(path)} --by agent/NAME`, good).written;
	};
	const accept = (w: { path: string; digest: string }) => {
		assert.equal(h.json("wiki inbox").suggestions[0].needs_owner, true);
		return h.json(`wiki accept ${w.path} --expect ${w.digest} --owner-said "yes" --by agent/NAME`).written;
	};
	h.put("notes/" + path, "---\ntitle: [x\n---\nText\n");
	assert.ok(h.problems().some((p) => p.rule === "header.yaml"));
	assert.equal(accept(repair()).trust, "owner-said");

	const swap = (word: string) => { h.put("notes/" + path, h.read("notes/" + path).replace(/\n[^\n]*\n$/, "\n" + word + "\n")); h.sh("git commit -qam " + word, "", "notes"); };
	h.sh("git switch -qc other", "", "notes"); swap("One");
	h.sh("git switch -q main", "", "notes"); swap("Two");
	assert.equal(h.try("git merge other", "", "notes").status, 1);
	assert.ok(h.problems().some((p) => p.rule === "git.conflict"));
	assert.deepEqual(accept(repair()).warnings.map((w: { rule: string }) => w.rule), ["git.old_text", "git.commit"]);
	h.doc("git add PATH", { PATH: path }, "", "notes");
	h.doc("git commit", { commit: "commit --no-edit" }, "", "notes");
	h.sh("wiki index");
	assert.equal(h.sh("git status -s", "", "notes"), "");
	assert.deepEqual(h.problems().filter((p) => p.level === "error"), []);
});

test("every command and option in the texts is real, and ran here", () => {
	// A bare name such as `wiki suggest` counts when a longer form of it ran.
	const names = [...written].filter((c) => /^wiki [a-z]+$/.test(c));
	const real = JSON.parse(new Home("help").sh("wiki help --json"));
	const commands = new Set(real.commands.map((c: { name: string }) => c.name));
	for (const name of names) assert.ok(commands.has(name.slice(5)), name);
	assert.deepEqual([...written].filter((c) => !ran.has(c) && !names.includes(c) && !["wiki new --suggest"].includes(c)), []);
	const options = new Set([...real.options, ...real.commands.flatMap((c: { options: unknown[] }) => c.options)].map((o: { name: string }) => o.name));
	const git = ["--global", "--no-rebase", "--no-edit"];
	for (const text of texts) for (const [option] of text.matchAll(/(?<![\w-])--[a-z][a-z-]+/g)) assert.ok(options.has(option) || git.includes(option), option);
});
