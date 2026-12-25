# Guide

Three parts. Each one works alone.

- [A person alone](#a-person-alone)
- [A team](#a-team)
- [An AI agent](#an-ai-agent)

On Windows, read [Windows](#windows) too.

Install `wiki` first, as the [README](../README.md#install) says.

## A person alone

### Start

```sh
wiki init ~/notes
```

The first wiki becomes the default, and every command finds it. With more than one wiki, `wiki init DIR --default` chooses another default, and `--vault DIR` or `WIKI_VAULT` goes before it.

```sh
wiki new "Sourdough bread" --about "How we bake the weekly bread" --text "Feed the starter the evening before."
wiki find "bread starter"
wiki show topics/sourdough-bread.md
```

In an empty folder `init` chooses the strict rules: every page has a full header and a fixed place. If you want plain Markdown files with no rules on top, use `wiki init ~/notes --rules simple`. [format.md](format.md#strict-and-simple) compares the two.

### Notes that you have already

You can turn a folder of notes, for example an Obsidian vault, into a wiki:

```sh
wiki init ~/old-notes --default
wiki check
```

A folder that holds Markdown pages gets the simple rules.
Your files stay as they are. Any Markdown file is a page, and `[[links]]` work as in Obsidian. The program does not read folders whose name starts with a dot. An `index.md` that you wrote stays yours, in small or capital letters, and is a page like any other. In the top folder it has the name of the list that the program makes, so the program makes none, and `wiki check` says so. You can ignore the warning, or rename the file.

The program uses the folders `inbox/` and `archive/` itself. `init` warns about a folder such as `Inbox/`: rename it. A plain note in `inbox/` is no suggestion, and searches leave it out.

`init` does not commit your notes. Read what `check` says first, because a secret that goes into Git stays in its history. Then commit them yourself:

```sh
cd ~/old-notes
git add -A
git commit -m "My notes"
```

`git add -A` also adds folders such as `.obsidian/`; only its `workspace` files stay out, because `init` puts them into `.gitignore`. Add what else you do not want there first.

The folder needs a Git repository of its own. Inside another repository the program commits nothing and says so.

### Editing in an editor

You can change any page in any editor. The program sees the change at the next command. It does not commit your edit until it replaces that page, so commit your edits with Git yourself. Run `wiki check` after larger changes.

When you edit a page that somebody had checked with `accept`, its trust becomes `changed-since-check`.

### Backup

Every change that `wiki` makes is in Git on your computer only. Make an empty repository on another computer or a Git host, and push to it:

```sh
git -C ~/notes remote add origin ADDRESS
git -C ~/notes push -u origin HEAD
```

`ADDRESS` is the address of that repository. Later, `git -C ~/notes push` is enough. The program never pushes.

## A team

### Set up

One person makes the wiki and pushes it:

```sh
wiki init ~/team-wiki
cd ~/team-wiki
git remote add origin ADDRESS
git push -u origin HEAD
```

The others clone it:

```sh
git clone ADDRESS ~/team-wiki
wiki init ~/team-wiki --default
wiki index
```

On Windows, a wiki without the line `*.md -text` in `.gitattributes` needs another `git clone` line, see [Line ends](#windows).

The settings file `wiki.yaml` is in Git, so everybody has the same [rules](format.md#strict-and-simple). Each person needs a name and email in Git.

### Project pages

A project has one folder and one project page:

```sh
wiki new "Shop" --type Project --name shop --about "The bread shop website" --source https://github.com/owner/shop
wiki new "Build the shop" --project shop --type Runbook --about "How to build the website"
```

The second page starts as a draft with the six runbook headings. Fill them in: edit the file and commit it, or suggest a new text as below.

### Suggest and accept

One person suggests, another checks. For a new page, write the whole page to a file. [format.md](format.md) shows the header.

```sh
wiki suggest projects/shop/ovens.md --file page.md
```

For a page that exists, write the new text without the header, take the digest from `wiki show`, and say who you are. The page keeps its header:

```sh
wiki show projects/shop/ovens.md
wiki suggest projects/shop/ovens.md --file text.md --expect sha256:... --by person:anna
```

The one who checks:

```sh
wiki inbox
wiki show inbox/2026-12-25-ovens.md
wiki accept inbox/2026-12-25-ovens.md --expect sha256:... --by anna
wiki reject inbox/2026-12-25-ovens.md --expect sha256:... --reason "Already on another page"
```

Run `accept` or `reject`, not both. Suggestions are commits, so push and pull to see them on another computer. `accept --by anna` gives the trust `machine-confirmed`, also when `anna` is a person.

With the strict rules, decisions and personal pages need the owner:

```sh
wiki accept inbox/2026-12-25-close-on-mondays.md --expect sha256:... --owner
```

When the owner says yes to an agent in a chat, the agent passes it on with the owner's words:

```sh
wiki accept inbox/2026-12-25-close-on-mondays.md --expect sha256:... --owner-said "yes, closed on Mondays" --by agent/worker
```

The owner is whoever your team agrees on. Both ways stop mistakes. They do not prove who typed the command. A page tells them apart: its trust is `owner-reviewed` or `owner-said`.

### Pull and push

The program commits, but it never pulls or pushes.

```sh
git pull --no-rebase --no-edit
wiki index
git push
```

Without the two options, Git can stop when you and somebody else both made changes, because it does not know how to join them.

The generated lists are not in Git, so two people who add pages get no conflict in them. `wiki index` brings your lists up to date.

### A merge conflict

When two people changed the same lines of one page, `git pull` reports a conflict. `wiki check` names the page and the line, and `show` and `find` mark it.

1. Open the page. Keep the text that is right.
2. Remove the lines with `<<<<<<<`, `=======` and `>>>>>>>`.
3. Run `wiki check`.
4. Run `git add` on the page, then `git commit`.

While the merge is open, the program cannot commit, so finish the merge before other changes.

A page that somebody had checked is now `changed-since-check` if its text differs from the checked one. Have somebody check it again.

### Check in CI

`wiki check` exits with status 1 when there are errors, so a CI job can run it:

```sh
wiki check --vault .
```

Install the [download](../README.md#install) for the system of the runner. Give the job the whole Git history, because a source can name an old page by its commit. With `--repo NAME=CHECKOUT` it also warns when files in `applies_to` changed after a page was checked.

## An AI agent

This part is for any agent that can run shell commands. The agent needs the program in its `PATH`. It gets JSON, because its output is a pipe.

### Give it the skill

```sh
wiki skill --install
```

The [skill](../skills/wiki/SKILL.md) holds the rules for the agent: when to look something up, what goes live, what waits, and what needs your yes. The command writes it to `~/.agents/skills/` and `~/.claude/skills/`, and with `--to DIR` to another skills folder. After an update of the program run it again; `wiki check` reminds you.

For an agent that reads no skills, or one that forgets the wiki, put this into your `AGENTS.md` or `CLAUDE.md`:

```markdown
## Wiki

What earlier work left behind is in a wiki. Before you investigate something, run `wiki find "<two to four key words>"`. Before you use the wiki for the first time in a session, read its rules: the `wiki` skill, or `wiki skill`, which prints them.
```

### Name pages when a file is opened

A page can say which files it is about, with `applies_to`. `wiki match FILE` prints one line for each such page, and nothing when there is none. If your agent has hooks, run it after the agent reads or edits a file, and add the output to what the agent sees. Then the agent learns about the page while it works on the file.

### Who goes through the inbox

You can, or the agent when you ask for it. A second agent that only keeps the wiki can do it too: [wiki-agent.md](../examples/wiki-agent.md) is an example to adapt. It works while you are away, so what needs your yes stays in the inbox.

### Pi

For the Pi agent there is an extension that adds the `Wiki page:` line by itself. See [pi-pointer/README.md](../pi-pointer/README.md). `wiki find --sessions` also searches old Pi sessions.

## Windows

The commands are the same. These things differ.

**Where the wiki is.** The path of the default wiki is in `%USERPROFILE%\.config\wiki\vault`, and `wiki init` writes it. To set `WIKI_VAULT` for every new window, run this once in PowerShell:

```powershell
setx WIKI_VAULT "$HOME\notes"
```

**Paths.** The program takes `topics\bread.md` and `topics/bread.md` for the same page. In answers, links and `applies_to` a path always has `/`.

**Names.** Windows has names that no file can have, such as `con.md`, `nul.md` or a name with `:` or `?`. The program refuses them on Windows. On a Mac and on Linux it does not, and then Git on Windows cannot fetch the page. In a team with Windows computers, avoid them.

**Line ends.** Git for Windows is often set to write other line ends into your files than it stores (`core.autocrlf`). The digest of a page then differs from that on other computers, and a page that somebody checked looks changed. `wiki init` prevents this: it writes the file `.gitattributes` with the line `*.md -text`, and Git then leaves the line ends of pages alone in every clone. When the folder already has a `.gitattributes`, or pages in Git, `init` changes nothing, and warns when the line is needed.

The warning `git.line_ends` from `check`, or after a change, means that this folder already has other line ends than Git. An approval that you give here does not count for others. To repair it:

1. Run `wiki index`, which commits changes that still wait. Commit your own edits, then run `git push`.
2. Clone into a new folder: `git clone -c core.autocrlf=false -c core.eol=lf ADDRESS`. Run `wiki init DIR --default` with the new folder, or set `WIKI_VAULT` to it.
3. Keep the old folder for now. Copies of old texts in `.wiki/kept/`, and notes about changes that wait for a commit in `.wiki/git/`, are only there. Copy what you need, and delete the old folder only then.
4. In the new folder, make `*.md -text` the last line of `.gitattributes`, commit it and push. Others who have the warning clone again too.
5. For each page that you approved in the old folder, use `suggest` and `accept` again.

**Files that are open.** Some programs keep a file to themselves while it is open. Then the program answers `busy` and stores nothing. Close the file there and repeat the command.

**Text from PowerShell.** Give a text with `--file FILE` instead of a pipe into `--file -`: Windows PowerShell 5.1 replaces letters such as `é` with `?` in a pipe. Save the file as UTF-8. To read the output of `wiki` into another command, first run:

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
```
