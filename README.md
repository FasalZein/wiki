# wiki

`wiki` keeps what you know in plain Markdown pages, and your AI agent does the work. You say what to remember or ask a question. The agent writes, finds, checks and repairs the pages through this command-line program. You read them in Obsidian or any editor, and nothing counts as your decision without your yes.

It is for one person or a team. Every change goes into Git on your computer. It runs on Macs with an Apple chip, on Linux and on Windows. It is young: version 0.1.0, so keep a pushed copy of your notes.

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

## Give it to your agent

```sh
wiki skill --install
```

This writes a skill, which tells an agent how to use the wiki, for Claude Code, Codex, Pi, Cursor, Gemini CLI and OpenCode. For another agent see the [guide](docs/guide.md#an-ai-agent). Start a new session, and say what you want:

- "Make me a wiki in ~/notes."
- "Turn my Obsidian folder into a wiki."
- "Remember that the oven needs 20 minutes to heat up."
- "What do we know about the oven?"
- "Go through what waits."
- "Is the wiki healthy?"

What you tell the agent to remember is there at once, marked as `unverified`. What it wants to add on its own waits in an inbox.

## Read it in Obsidian

Open the folder of the wiki as a vault. `index.md` lists the pages, unless you have an `index.md` of your own. You can change a page there, or in any editor.

## What your yes means

For a decision, a page about you, or a page that you approved before, the agent shows you the text and asks. When you say yes, the page goes live. It keeps your words, the name of the agent and a digest of the text, so a later change shows.

This stops mistakes. It does not prove that you said it: a program that can run `wiki` can also make up your yes.

## By hand

Everything works without an agent too:

```sh
wiki init notes
wiki new "Sourdough bread" --about "How we bake the weekly bread" --text "Bake at 230 degrees for 35 minutes."
wiki find "bread"
wiki show topics/sourdough-bread.md
wiki check
```

`init` makes the wiki and names it as the default, so every command finds it. `check` warns that no other page links to this one yet, which is only a hint.

## Where to go next

- The guide for [one person](docs/guide.md#a-person-alone), for [a team](docs/guide.md#a-team) and for [an AI agent](docs/guide.md#an-ai-agent).
- [The format of a page](docs/format.md) and [all commands](docs/commands.md).

## What it does not do

- It does not search by meaning. It finds words.
- It has no web page.
- It does not sync. You run `git pull` and `git push`.
- It does not prove who somebody is. A yes stops mistakes, not a determined person or program.
- It does not split Chinese or Japanese text into words.
- It has no version for Macs with an Intel chip or for Windows on ARM.
- The Windows version was tested on Windows Server 2025 and 2022, which share their base with Windows 11 and 10. Nobody has tested it on a Windows 10 or 11 computer yet.
- The Linux version was tested on Debian and Alpine in containers, for Intel and AMD only on an emulated processor.

## Licence

MIT. See [LICENSE](LICENSE).
