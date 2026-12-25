# wiki

`wiki` is a command-line program for a knowledge base of plain Markdown files. People and their AI agents share it: they search and read it, suggest changes, approve them and check the pages. It is for one person or a team who want every change in Git.

It runs on Macs with an Apple chip, on Linux and on Windows. It is young: version 0.1.0, so keep a pushed copy of your notes.

It is written in Blood, and a search in about 2,900 notes takes 0.04 seconds and 25 MB of memory (measured on an M4 Pro).

## Install

From the Releases page of this repository, get the file for your computer and the file with the same name and `.sha256` at the end. Put both into one folder.

| Your computer | File |
|---|---|
| Mac with an Apple chip, macOS 15 or later | `wiki-0.1.0-macos-arm64.tar.gz` |
| Linux on Intel or AMD | `wiki-0.1.0-linux-x86_64.tar.gz` |
| Linux on ARM | `wiki-0.1.0-linux-arm64.tar.gz` |
| Windows 10 or 11, 64-bit, on Intel or AMD | `wiki-0.1.0-windows-x86_64.zip` |

On a Mac, run in that folder:

```sh
shasum -a 256 -c wiki-0.1.0-macos-arm64.tar.gz.sha256 &&
tar -xzf wiki-0.1.0-macos-arm64.tar.gz &&
xattr -dr com.apple.quarantine wiki-0.1.0-macos-arm64 &&
mkdir -p ~/.local/bin &&
mv wiki-0.1.0-macos-arm64/wiki ~/.local/bin/ &&
export PATH="$HOME/.local/bin:$PATH" &&
wiki version
```

On Linux with Intel or AMD (on ARM, write `arm64` for `x86_64`):

```sh
sha256sum -c wiki-0.1.0-linux-x86_64.tar.gz.sha256 &&
tar -xzf wiki-0.1.0-linux-x86_64.tar.gz &&
mkdir -p ~/.local/bin &&
mv wiki-0.1.0-linux-x86_64/wiki ~/.local/bin/ &&
export PATH="$HOME/.local/bin:$PATH" &&
wiki version
```

On Windows, open PowerShell in that folder:

```powershell
$zip = "wiki-0.1.0-windows-x86_64.zip"
if ((Get-FileHash $zip).Hash -eq (Get-Content "$zip.sha256").Split(" ")[0]) {
  Unblock-File $zip
  Expand-Archive $zip .
  $bin = "$env:LOCALAPPDATA\Programs\wiki"
  New-Item -ItemType Directory -Force $bin | Out-Null
  Move-Item -Force wiki-0.1.0-windows-x86_64\wiki.exe $bin
  $path = (Get-Item HKCU:\Environment).GetValue("Path", "", "DoNotExpandEnvironmentNames")
  if (($path -split ";") -notcontains $bin) {
    Set-ItemProperty HKCU:\Environment Path "$path;$bin" -Type ExpandString
    [Environment]::SetEnvironmentVariable("WIKI_NEW_PATH", $null, "User") # tells Windows to read the path again
  }
  $env:Path += ";$bin"
  wiki version
} else { "The download is damaged. Nothing was installed." }
```

At the end you see `wiki 0.1.0`. When the checksum is wrong, nothing is installed: get both files again. On a Mac and on Linux, put the `export` line into `~/.zshrc` or `~/.bashrc` too, so that a new terminal finds `wiki`.

On a Mac: the program is not signed by Apple. The `xattr` line removes the mark that a browser puts on a download. With the mark, macOS says that it "could not verify" the program and stops it, and the terminal prints `killed`. It runs only when the checksum is right. Run the block only when you trust where the files come from.

On Windows: the program is not signed. `Unblock-File` removes the mark that a browser puts on a download, so that Windows does not stop the program. Run the block only when you trust where the files come from.

The program needs Git (on Windows, [Git for Windows](https://git-scm.com/download/win)), and Git needs your name and email. Set them before you make a wiki, because without them Git may make up a name from your computer account:

```sh
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

To build it yourself, see [program/README.md](program/README.md).

## The first five minutes

Make a wiki in a new folder:

```console
$ wiki init notes
/path/to/notes is a wiki now, with the strict rules.

Tell your shell where it is. Put this line into ~/.zshrc or ~/.bashrc, and open a new terminal:

    export WIKI_VAULT=/path/to/notes

Then make a page:

    wiki new "My first page" --about "What it tells" --text "The text"
```

`/path/to/notes` stands for the full path of your folder. On Windows the line is `setx WIKI_VAULT C:\path\to\notes`, for PowerShell, and it counts for every new window. Run the line, then make a page, find it and read it:

```console
$ wiki new "Sourdough bread" --about "How we bake the weekly bread" --text "Feed the starter the evening before. Bake at 230 degrees for 35 minutes."
Stored topics/sourdough-bread.md

$ wiki find "bread starter"
Sourdough bread  (topics/sourdough-bread.md)
    Topic, stable, unverified
    Feed the starter the evening before. Bake at 230 degrees for 35 minutes.


$ wiki show topics/sourdough-bread.md
topics/sourdough-bread.md
Topic, stable, unverified
Checked or written today
Digest sha256:2a11435f3b0bba8fe92bb90d618b1e64d83a4a5b9b1f1fb0fa0f0959e7cc7c8b

---
type: "Topic"
title: "Sourdough bread"
description: "How we bake the weekly bread"
status: stable
sources:
  - resource: "person:anna"
generated: { by: "person:anna", at: "2026-12-25T07:56:24Z" }
---
Feed the starter the evening before. Bake at 230 degrees for 35 minutes.

$ wiki check
Warning: topics/sourdough-bread.md: No page links here
1 page, 0 errors, 1 warning
```

The warning is only a hint: no other page links to this one yet. `unverified` means that nobody has checked the page. The digest names this exact text; you need it to change the page.

## Where to go next

- [One person](docs/guide.md#a-person-alone): use it for your own notes, also notes that you have already.
- [A team](docs/guide.md#a-team): share it through Git, suggest and accept changes.
- [An AI agent](docs/guide.md#an-ai-agent): let your agent read it and suggest pages.
- [The format of a page](docs/format.md) and [all commands](docs/commands.md).

## What it does not do

- It does not search by meaning. It finds words.
- It has no web page.
- It does not sync. You run `git pull` and `git push`.
- It does not prove who somebody is. `--owner` stops mistakes, not a determined person or program.
- It does not split Chinese or Japanese text into words.
- It has no version for Macs with an Intel chip or for Windows on ARM.
- The Windows version was tested on Windows Server 2025 and 2022, which share their base with Windows 11 and 10. Nobody has tested it on a Windows 10 or 11 computer yet.
- The Linux version was tested on Debian and Alpine in containers, for Intel and AMD only on an emulated processor.

## Licence

MIT. See [LICENSE](LICENSE).
