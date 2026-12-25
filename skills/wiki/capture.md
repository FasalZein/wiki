# Turn a source into pages

For a long text, a document, a talk or a session that holds more than one thing. The table under "Remember" in [SKILL.md](SKILL.md) says which page goes live and which waits.

1. **List what it holds** before you write: each thing that a reader would look up alone. Leave out what is only true today.
2. **`find` each one.** What the wiki has already gets corrected or left; only the rest becomes new pages.
3. **Show the user the list** when it is longer than about five pages, and let the user cut it.
4. **Make the page of the source first**, with `--type Source`: what it is, who made it, when, where it lies. It goes to `sources/`, and the other pages name it with `--source /sources/NAME.md`. For a file on this computer, its own `--source` is `person:NAME`, who gave it to you; the text names title, maker and edition.
5. **Write one page for each thing**, the ones that others link to first. A link is a Markdown path relative to the page, such as `[Preheat](preheat-the-oven.md)`; it works in Obsidian too. Link where a reader needs the other page to go on.
6. **Mark what is not in the source.** A claim keeps its owner ("the maker says 230 degrees"). Your own conclusion starts with "Inferred:". When two sources differ, name both.
7. **Run `wiki check`.** Done when every thing on the list is a page, a correction or left out with a reason, and `check` names no dead link, missing source or error in your pages.

Tell the user the pages, one line each, and what you left out.

## A runbook

Use `--type Runbook` for steps that somebody will repeat. Its headings are fixed: `## When to use`, `## Before you start`, `## Steps`, `## Check`, `## If it fails`, `## Undo`. Write exact commands, and what the reader should see after each.

It is a draft until somebody ran it, and again after each change. When you ran the steps yourself, `suggest` the text, also when it is live already, and accept it:

```sh
wiki accept inbox/2026-12-25-release.md --expect sha256:... --by agent/NAME --ran "all steps, on the test server"
```

Name only steps that you ran.

## A page about code

`--applies-to "shop:src/build/**"` ties a page to files of a repository; `shop` is the last part of its `origin` address. `wiki match FILE` then names the page to whoever opens the file, and `wiki check --repo shop=CHECKOUT` warns when the files changed after the page was written or checked.
