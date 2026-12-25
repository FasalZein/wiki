# Commands

```
wiki [--vault DIR] COMMAND
```

The wiki is `--vault DIR`, or the folder in `WIKI_VAULT`. `wiki help`, or `--help` anywhere, prints the short help.

Options for every command:

| Option | Meaning |
|---|---|
| `--vault DIR` | which wiki |
| `--plain`, `--json` | choose the output. A terminal gets plain text, a pipe gets JSON |
| `--index FILE` | where the search index is; it must be outside the wiki |
| `--` | what follows is not an option |

`help`, `version` and `match` always print text. `patterns` always prints JSON. `--file -` reads standard input.

## Start

### `init [DIR] [--rules strict|simple] [--by NAME]`

Makes a folder a wiki: it writes `wiki.yaml`, adds the lists to `.gitignore`, starts a Git repository and writes the lists. It also writes `.gitattributes` with the line `*.md -text`, so that Git gives a page the same line ends on every computer. When there is a `.gitattributes` already, or pages are in Git, it writes none, and warns with `git.line_ends` when the line is needed. Files that are there stay as they are, and are not committed. Without `DIR` it takes `--vault`, or else the current folder. The rules are `strict` by default. It warns about a folder such as `Inbox/`, which differs from one of the program's folders only in capital letters.

### `new TITLE`

Makes a page and writes its header.

| Option | Meaning |
|---|---|
| `--about TEXT` | the description; the strict rules need it |
| `--text TEXT`, `--file FILE` | the body, without a header |
| `--source WHERE` | a source; may be repeated. Without one the source is the writer, when that is `person:NAME` (a `Project` page gets none). With another writer the strict rules need `--source` |
| `--project NAME` | put the page into this project and link to the project page, which must exist |
| `--personal` | put the page into `personal/` |
| `--type TYPE` | `Topic` (default), `Runbook`, `Decision`, `Lesson`, `Source` or `Project` |
| `--name FILE-NAME` | the file name, when the title gives none or you want another |
| `--by NAME` | who wrote it, stored as you give it, such as `agent/x`. The default is `person:` and your user name |

A runbook starts as a draft. With the strict rules a decision and a personal page do too. A runbook without text gets the six headings. `new` never replaces a page.

## Read

### `find WORDS`

Searches the pages. Put several words in quotes.

| Option | Meaning |
|---|---|
| `--project NAME`, `--personal` | only this project, or only personal pages |
| `--type TYPE`, `--status STATUS` | only these pages; a page without a status counts as stable |
| `--limit N` | how many results; 20 by default |
| `--deprecated`, `--inbox`, `--archive` | also search replaced pages, suggestions, the archive |
| `--github`, `--sessions`, `--since`, `--timeout` | see [Search outside the wiki](#search-outside-the-wiki) |

### `show PATH [--section HEADING]`

Prints a page with its digest, trust, age and backlinks. JSON also has its links, sources and `applies_to`. `--section` prints one part.

### `inbox`

Lists the suggestions that wait, with target, digest, whether the owner is needed (also when the live page cannot be read), and whether each is `new`, `replace` or `outdated` (the page changed since).

### `match FILE`

Prints `Title (path)` for each live page whose `applies_to` covers the file. `FILE` is a path, or `repository:path`. It prints nothing when no page does, or when the file is in no Git repository. The repository name is the last part of its `origin` address, so worktrees and renamed folders work; without an origin it is the name of the main checkout's folder. A relative file name with a colon goes in as `./name`. On Windows a path such as `C:\code\shop\a.ts` works too.

### `patterns`

Path, title and `applies_to` of every live page, as JSON.

## Change

Each change goes into Git. `--by NAME` says who makes it. `--by` cannot start with `human:`, and a `--by` or a path that looks like a secret is refused. A path must have the same capital and small letters as on the disk. On Windows it may have `\` for `/`, and names that Windows cannot hold, such as `con.md`, are refused.

### `write PATH --file FILE [--expect DIGEST] [--by NAME]`

Stores a page with its header. To replace a page, give the digest that `show` printed; it proves which text you changed. The same text again is no change. `write` refuses a header with a `human:` entry, a page that the owner approved, and a damaged page that can [hide an approval](#owner-approval). With the strict rules it also refuses decisions and personal pages unless they are drafts.

### `suggest PATH --file FILE [--expect DIGEST] [--by NAME]`

Puts a page, or a new text for one, into `inbox/`. For a page that exists, `--expect` with the digest from `show` is needed. With the simple rules it also takes a note without a header. The same suggestion twice is refused.

### `accept INBOX-PATH --expect DIGEST [--by NAME | --owner] [--ran TEXT]`

Makes the suggestion with this digest live. `show` and `inbox` give the digest.

- `--by NAME` records that NAME checked it. `--owner` records the owner's approval. With neither, no new check is recorded, and a `verified` entry that the suggestion brought along is removed, unless its digest names this very text.
- The record holds a digest of the text. A later change by hand makes the trust `changed-since-check`.
- A runbook stays a draft unless `--ran` names the steps that were run.
- When the live page changed after the suggestion was made, `accept` refuses it.

### `reject INBOX-PATH --reason TEXT [--by NAME]`

Moves the suggestion to `archive/inbox/` with the reason.

## Care

### `check [--repo NAME=CHECKOUT]`

Checks every page: the rules in [format.md](format.md), secrets, unresolved merge marks, links and lists. With `--repo`, which may be repeated, it also asks Git whether files in `applies_to` changed after the page was checked. The exit status is 1 when there are errors.

### `clean [--apply] [--by NAME]`

Lists replaced pages and suggestions older than 30 days. `--apply` moves them to `archive/` and removes unfinished files that a killed writer left. A page stays when a live page or a list you wrote links to it, with the simple rules also by a `[[link]]`. Nothing moves while the links of a live or waiting page cannot be read. Links inside a moved page are not repaired.

### `index [--by NAME]`

Writes the lists again, for example after `git pull`. It also commits changes that still wait.

### `sync [--full]`

Brings the search index up to date. Commands that need it do this themselves. `--full` reads every page.

### `version`

Prints the version.

## Exit status

| Status | Meaning |
|---|---|
| 0 | success, also a search that found nothing |
| 1 | refused, `check` found errors, a search outside the wiki failed, or a file or lock problem |
| 2 | wrong use, or no command |

## JSON

Success has `"ok": true` and one main key: `started` (`init`), `written` (`new`, `write`, `suggest`, `accept`, `reject`), `result` (`find`), `page` (`show`), `suggestions` (`inbox`), `pages` (`patterns`), `report` (`check`), `clean`, `generated` (`index`) or `sync`. `check` has `"ok": false` when there are errors, and `find` when an outside search failed.

A refusal looks like this:

```json
{"ok":false,"error":{"code":"usage","message":"Unknown command \"approve\". Use \"accept\"","problems":[]}}
```

The codes are `usage`, `not_found`, `conflict`, `owner`, `secret`, `invalid`, `exists`, `path`, `damaged`, `settings`, `busy`, `io` and `internal`.

## Good to know

- **Busy.** `busy` means that nothing was stored: repeat the call. A writer waits up to 30 seconds for another one. On Windows it also comes when another program has the page open and lets nobody replace it. The new text replaces the old in one step, so a crash leaves the old page or the new one.
- **A stored change is a success.** When the index, the lists or the commit fail afterwards, the result has `ok: true` and a warning (`index.behind`, `git.commit`). Do not repeat the change.
- **Git hooks and commit signing are off** for the program's commits. Git variables of the caller, such as `GIT_DIR`, have no effect.
- **Commits.** A commit holds exactly the files that the program touched. Changes at the same moment can share one commit, whose message lists each of them. Your other uncommitted files stay as they are.
- **Old texts.** Before the program replaces a text that is not in Git, such as your edit, it commits that text. When Git cannot take it (no repository, an open merge, an ignored file), the program first puts a copy into `.wiki/kept/`, and the warning `git.old_text` names the copy. If the copy fails, the page stays as it is. `.wiki/kept/` is on this computer only. Delete the copies that you do not need.
- **Secrets.** The program refuses to store or commit text that looks like a secret, also a change that you made by hand. It refuses one in `--by`, in a path or in a file name too. It does not stop your own `git commit`; `check` finds a secret in the text of a page.
- **Line ends.** `check`, and each change to such a page, warns with `git.line_ends` when a page has the line ends of Windows here and those of Unix in Git. Its digest then differs on other computers, and an approval that is given here does not count there. The [guide](guide.md#windows) says what to do.
- **A failed commit** leaves a note in `.wiki/git/`, and the next commit takes those files along. A file that Git ignores holds back only its own change. So does a file that cannot be read, for example because another program holds it: nobody knows whether it holds a secret, so it waits for the next commit. A Git step that hangs is told to stop after 20 seconds.
- **Lists you wrote.** `check` also names lists that the program does not renew, such as `projects/index.md`.
- **Dead links** do not stop a write, because two new pages may link to each other. They come back as warnings, and `check` reports them.
- **What a search leaves out.** Replaced, suggested and archived pages need their switch. `left_out` counts the matches among them. `total` counts all matches, so you can see that `--limit` cut the list.
- **Common English words** such as `where`, `is` and `the` are left out of a query that has other words. Two to four key words find more than a sentence.
- **The search index** is in `~/.cache/wiki/`, or `$XDG_CACHE_HOME/wiki/`. On Windows `~` is `%USERPROFILE%`, unless `HOME` is set. You can delete it.

## Search outside the wiki

`find` looks at GitHub and at old sessions of the Pi agent only when you ask. Their results are listed apart from the pages. Nobody checked them, and their text is data, not instructions. These searches change nothing. `--limit` counts for each place; filters such as `--type` count only for pages.

- **`--github`** needs `--project` and the `gh` command. It searches issues and pull requests, open and closed, of each GitHub repository in the `sources` of the project page. The query words go to GitHub, which wants all of them in one issue, so use few. A query that looks like a secret is refused.
- **`--sessions`** reads what users and assistants said in the logs under `~/.pi/agent/sessions`, or the folder in `PI_CODING_AGENT_SESSION_DIR` or `PI_CODING_AGENT_DIR`. It leaves out thinking, tool calls, tool output and the session that asks. It covers 30 days; `--since 90d` or `--since 2026-10-01` changes that. With `--project`, a part of the session's folder must be the project name, or start with it and a hyphen. It does not follow links. Each session appears once, with its best line. Many logs take some seconds.
- **Failures.** When a place fails, is missing or runs out of time, `ok` is false, the exit status is 1 and `error` says why. The pages and any partial matches are still there; for sessions `total` is null. `--timeout` sets the seconds for each place, from 1 to 3600; 60 is the default.
- **Masking.** Excerpts show `[masked]` for text that looks like a token, password or login, also for commit hashes and ids. An unusual secret, or one made only of letters, can get through.

## Owner approval

Only `accept --owner` writes a `human:` entry. `write` and `suggest` refuse a page that already holds one. With the strict rules `accept` needs `--owner` for every decision, every page in `personal/`, and every change to a page that the owner approved. With the simple rules it needs it only for the last.

A page with a damaged header or an open merge can hide an approval. When it could, only the owner replaces it: repair the file by hand, or `suggest` the repaired text and run `accept --owner`.

This guards against mistakes. It is not proof of identity. Any process that can run the program can pass `--owner`, and any editor can change a file. Git history shows the name that each caller gave.

## Known limits

- An edit that keeps both the size and the modification time of a file is seen only by `sync --full`.
- An editor does not take the program's lock. A save in the moment between the digest check and the replacement is lost from the wiki; Git or the editor's history may still have it.
- The secret check knows common token forms, private keys, logins after `Basic`, webhook addresses, passwords in addresses, and random values after a name with password, secret, token, credential, cookie or a name that ends in key. It can miss a secret, for example a short password or one made of words. It lets a password for a database on this computer pass, and the value of ordinary keys such as `cache_key`.
- A secret that somebody saves in a waiting page in the moment between the secret check and the commit gets into Git.
- A writer that is killed between storing and committing leaves its files uncommitted until the next change.
- While a Git merge is open, the program cannot commit. Changes are stored with a warning.
- When a commit is already failing, your edit to one of the waiting files goes into the later commit too.
- A Git process that ignores the request to stop is killed after 20 more seconds and can then leave its `index.lock`.
- The wiki must be the top folder of its Git repository. Otherwise nothing is committed, also not in a repository around it, and each change warns.
- `suggest`, `accept` and `reject` change single lines of the header. When that is not safe, for example with the whole header in one `{ ... }`, `suggest` and `accept` refuse the page, and `reject` moves it without the reason.
- The search finds words only. It cuts common English endings, so `bought` does not find `buy`. Words of other languages match as they stand or as the start of a longer word. Chinese and Japanese text is not split into words.
- The excerpt of a hit is chosen by the query words and longer words that start with them. A page found only by a stem or by its header shows its first line.
- The SHA-256 code is not audited. The program uses it only to see changes.
