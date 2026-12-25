# The format of a wiki

A wiki is a folder of Markdown files with a YAML header, plus the file `wiki.yaml`. Any editor can open it.

## The settings file

`wiki.yaml` has one key, `rules`: `strict` (the default) or `simple`. Git keeps the file, so everybody who shares the wiki has the same rules. Any other key or value is refused. A folder with `projects/` but no `wiki.yaml` counts as a wiki with strict rules.

## Folders

| Folder | What is in it |
|---|---|
| `projects/NAME/` | the pages of one project; `projects/NAME/NAME.md` is the project page |
| `topics/` | pages that belong to no single project |
| `personal/` | your preferences and habits |
| `sources/` | material that other pages name as their source |
| `inbox/` | suggestions that wait; the program puts them there |
| `archive/` | rejected suggestions and old pages |

The strict rules ask for this layout, with files directly in the project, topic and personal folders. File and project names use small letters, digits and single hyphens; files in `sources/` may have any name. The strict rules keep the names `index.md` and `log.md` for lists, everywhere: such a file that the program did not make gets a warning. With the simple rules only the places of the [generated lists](#the-generated-lists) are taken. An `index.md` elsewhere is a normal page, and so is your own note in the place of a list.

Write folder names as above, with small letters. A path that you give to a command must have the same capital and small letters as on the disk.

The program never reads folders or files whose name starts with a dot, such as `.git` or `.obsidian`, or anything in `node_modules` or `assets`. It does not follow symbolic links.

## Page types

| Type | For |
|---|---|
| `Project` | the page of a project, one for each project folder |
| `Topic` | how something works |
| `Decision` | what was decided, and why |
| `Runbook` | the steps of a procedure |
| `Lesson` | what went wrong once, and the rule that follows |
| `Source` | material that other pages rely on |

## Header keys

| Key | Meaning |
|---|---|
| `type` | one of the types above |
| `title` | the name of the page |
| `description` | one sentence, at most 220 characters, that lets a reader decide whether to open the page |
| `status` | `draft`, `stable` or `deprecated`. Optional: without it the page is stable |
| `tags` | a list of words; search finds them |
| `sources` | a list of entries with `resource`: where the facts come from. A `Project` page needs none |
| `generated` | `by` and `at`: who wrote the text below the header, and when. Optional |
| `verified` | `by` and `at`: who checked the page, and when. `accept` adds `text`, a digest of the checked text, and `ran` for a runbook. When an agent passed on the yes of the owner, `via` names the agent and `said` holds the owner's words. `move` adds `was`, the digest of the text that somebody saw, when it repaired a link since. A list of such entries works too |
| `stale_after` | a date after which the page needs a new check |
| `superseded_by` | the page that replaces this one; only with `status: deprecated` |
| `applies_to` | the files that the page is about, as `repository:path`, with `*`, `**` and `?` as wildcards. A folder covers everything in it |
| `asked_as` | how a person would ask for the page who does not know its words. More than eight lines give a warning |
| `suggested` | `to`, `base`, `at` and `by`, in the inbox only; `suggest` writes it |
| `rejected` | `at` and `reason`, in the archive only; `reject` writes it |

The program keeps other keys and never reports them. Dates look like `2026-12-25` or `2026-12-25T10:00:00Z`.

A source is one of these:

- a web address, such as `https://example.com/page`
- a page or file of the wiki, relative to the page, or from the top folder with a leading `/`
- `person:NAME`, for what somebody knows first hand
- `wiki-history:OLD-PATH@COMMIT`, for a page that was deleted; `check` looks it up in Git

A `file:` address means nothing on another computer. It is an error with the strict rules and a warning with the simple ones.

### A complete page

This is `projects/shop/release.md` after somebody accepted it:

````markdown
---
type: Runbook
title: Release the shop
description: How to put a new version of the shop online.
tags: [release, website]
sources:
  - resource: https://github.com/owner/shop
  - resource: shop.md
generated: { by: "person:anna", at: "2026-12-25T08:00:00Z" }
stale_after: 2027-12-01
applies_to: ["shop:src/**", "shop:release.sh"]
asked_as: ["how do I publish the new website", "put the changes online"]
status: stable
verified: { by: "anna", at: "2026-12-25T08:00:02Z", ran: "all steps", text: "sha256:e3dca319ae4896ed85edab1812325fea309655309fa393475d40c1907e96ccde" }
---
Part of [Shop](shop.md).

## When to use

A change is merged and customers should see it.

## Before you start

You can sign in to the web host.

## Steps

1. Run `./release.sh`.

## Check

The start page shows the new version number.

## If it fails

Read the last lines of the output. Run the script again.

## Undo

Run `./release.sh --previous`.
````

A replaced page has these two lines instead of `status: stable`:

```yaml
status: deprecated
superseded_by: ./release-by-tag.md
```

The inbox and the archive add one line each:

```yaml
suggested: { to: "projects/shop/release.md", base: "sha256:...", at: "2026-12-25T08:00:00Z", by: "agent/worker" }
rejected: { at: "2026-12-25T09:00:00Z", reason: "Already on another page" }
```

## Trust

`show` and `find` say how far somebody checked a page:

| Trust | Meaning |
|---|---|
| `unverified` | no `verified` entry |
| `machine-confirmed` | checked under a name, as `accept --by NAME` records it; the name can be a person or an agent |
| `owner-said` | the owner said yes to an agent, which passed it on with `accept --owner-said` |
| `owner-reviewed` | the owner approved it with `accept --owner` |
| `changed-since-check` | the text changed after the check, for example by hand |

The two approvals of the owner look like this:

```yaml
verified: { by: "human:owner", at: "2026-12-25T08:00:00Z", text: "sha256:..." }
verified: { by: "human:owner", at: "2026-12-25T08:00:00Z", via: "agent/worker", said: "yes, do that", text: "sha256:..." }
```

An entry without `via` counts as the first kind. Both make the page the owner's: only the owner replaces it.

Only an entry with a `text` digest, as `accept` writes it, can turn into `changed-since-check`.

## Runbook headings

With the strict rules a runbook has these six level-2 headings, once each, in this order: `When to use`, `Before you start`, `Steps`, `Check`, `If it fails`, `Undo`. It may have other headings too. A runbook without a `verified` entry must have `status: draft`. Search shows a draft runbook as `not run`.

A runbook that now lives in a repository can have the heading `## Moved to the repository`. Then it needs only `When to use`.

## Links

Use normal Markdown links with a relative path: `[Release the shop](release.md)`. Web and `mailto:` links are fine. A path that starts with `/`, another kind of address (such as `obsidian://` or `tel:`), or a path that leaves the wiki is an error with the strict rules and a warning with the simple ones.

With the strict rules, a page in a project must link to its project page. With the simple rules, `[[links]]` as in Obsidian are allowed: `[[Name]]`, `[[folder/Name]]`, `[[Name#Heading|shown text]]` and `![[picture.png]]`. They count as links in `show`, `check`, `clean` and `move`, also with code in the heading or the shown text.

- `.md` can be left out, and capital letters do not count.
- A path starts at the top folder of the wiki, as in Obsidian. When nothing is there, it is tried from the folder of the page, and then as the end of a longer path.
- A name without a folder fits the file in the top folder, else every file with that name. Files in `inbox/` and `archive/` count only when no other fits.
- When several files fit, Obsidian does not say which one it opens. So `check` warns with `link.unclear`, `show` and `clean` count all of them, and `move` refuses when it would change what the link can mean. Write the path to end the doubt.
- A block name behind `#^` and a heading are not checked.

## Strict and simple

| | `strict` | `simple` |
|---|---|---|
| Header | `type`, `title`, `description`, `sources` | none needed |
| `type` | one of the six | any word |
| Folders and file names | fixed, as above | any |
| A file in `inbox/` that is no suggestion | error | warning |
| `index.md` or `log.md` that is no generated list | warning | a normal page |
| `status`, `generated` | checked when present | not checked |
| `[[links]]` | error | allowed; a warning when nothing fits, or several files |
| Link or source that leads nowhere | error in `check`, warning on a write | warning |
| Link or source to a page that waits in the inbox | warning | warning |
| Link or source of a form that the wiki does not know | error | warning |
| Link to the project page | required | not required |
| Project folder without a project page | error | allowed |
| Same title twice in one project, or twice outside projects | error | allowed |
| Runbook headings | checked | not checked |
| Warnings for pages that nothing links to, or that look alike | yes | no |
| Owner approval | decisions, personal pages, and pages the owner approved | only pages the owner approved |

With both, these are errors: a header that cannot be read, something that looks like a secret, an unresolved merge, a wrong date in `verified` or `stale_after`, a `verified` entry without `by` or `at`, a malformed `applies_to` or `asked_as`, and a file that is not UTF-8. With both, only the owner replaces a damaged page that can [hide an approval](commands.md#owner-approval).

## The program's own files

The folder `.wiki` holds the program's locks, its copies in `kept/`, and its notes: `move.json` for a move that is not finished, and `git/` for changes that wait for a commit. The next command acts on these notes. They belong to one copy of the wiki, and Git must not keep them.

When there is a note and Git keeps any file in `.wiki`, somebody else can have written the note. Then every command stops with `damaged`, changes nothing, and names the files. Take them out of Git with `git rm -r --cached -- FILE`, and delete them unless you know that this program wrote them here. When Git gives no answer, a move stays unfinished and nothing is committed.

What stays open: the program can only ask Git. It trusts a `.wiki` that somebody copied by hand, unpacked from an archive or synced with another program, and a note that you took out of Git but did not delete. So leave `.wiki` out when you copy somebody else's wiki.

## The generated lists

The program writes three kinds of list:

- `index.md`: the start page
- `runbooks.md`: every runbook. The start page links to it when there is one
- `projects/NAME/index.md`: the pages of one project

It writes them after each change, and `wiki index` writes them again. They are not in Git: each copy of the wiki makes its own, so they give no merge conflict. After `git pull` run `wiki index`.

The program never replaces a list that somebody wrote or changed. It warns about it. To get its list back, rename or remove yours. With the simple rules a note of yours with such a name, in small or capital letters, is no list but a page: the program makes no list there, and only `check` says so. A list that you changed keeps its last line, `<!-- wiki list ... -->`, and so it stays a list. Without that line it is your note.
