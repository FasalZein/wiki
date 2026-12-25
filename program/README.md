# The wiki program

This folder is for people who build or change `wiki`. To use it, read the [README](../README.md) and [docs/](../docs/).

## Build and test

It is written in Blood. You need Blood 0.0.23, Clang 16 or later, Git, and Node for the tests in `test/`. `blood pkg fetch` downloads `md`, `yaml`, `ansi` and `verify` at the locked version. 

**Keep `BLOOD_QUERY_V2_COLD=1` set for every check, test and build that counts.** Blood 0.0.22 could link old code after an edit, and its tests could pass on it (compiler issue 2519). The issue is closed, but nobody has checked here that 0.0.23 is free of it. Build a program that somebody will use from a fresh checkout.

```sh
export BLOOD_QUERY_V2_COLD=1
cd program
blood pkg fetch
blood check
blood lint
blood test --timeout=100     # seconds for each test
blood build wiki.main -o /tmp/wiki
node test/start.mjs /tmp/wiki      # the first steps, and two people who share a wiki
node test/safety.mjs /tmp/wiki     # cases where text or secrets could get lost or out
node test/everyday.mjs /tmp/wiki   # daily use, many writers, killed writers
node test/places.mjs /tmp/wiki     # GitHub and session search, with a fake gh
node test/secrets.mjs /tmp/wiki    # secrets made up at run time: refused, and not in Git
```

### On Windows

You need the Windows version of Blood 0.0.23, LLVM with Clang 16 or later, the Visual Studio Build Tools for C++ with a Windows SDK, Git and Node. Clone with `git clone -c core.autocrlf=false`, because other line ends in the source change the texts of the program. In `program/`, in PowerShell:

```powershell
$env:BLOOD_QUERY_V2_COLD = "1"
blood pkg fetch
blood test --timeout=100
./build-windows.ps1 -Out wiki.exe
foreach ($t in "start", "windows", "places", "secrets", "safety", "everyday") { node test/$t.mjs wiki.exe }
```

`build-windows.ps1` puts the C runtime into the program. `blood build` alone makes a program that needs `VCRUNTIME140.dll`, which some Windows computers lack (compiler issue 1470). `test/windows.mjs` tests what only Windows has. `places.mjs` makes symbolic links, so it needs an administrator or the developer mode of Windows.

The workflow `.github/workflows/windows.yml` does all this on GitHub for each push to the branches `windows` and `main`, and when somebody starts it by hand. It keeps the download `wiki-VERSION-windows-x86_64.zip` and its `.sha256` as an artifact.

The test scripts run real processes in temporary folders.

`../release.sh` makes the download in `../dist/`: the program and every file in Git. It builds from the last commit, runs the tests on that build, and refuses while something is not committed. Set `BLOOD` to the compiler when it is not in `PATH`. `../release.sh linux` makes the two downloads for Linux in Docker; the head of the script says what it needs. It takes only the compiler with the checksum in the script.

## Ranking

The score of a page is the sum of three parts. The settings were tuned on test questions; they are constants in `find.blood`.

1. **Words (BM25F).** Each field has a weight: title 8, a runbook's `## When to use` 7 (its words also count in the body), file name, description and tags 4, headings 3, `asked_as` and body 1. In every field but the file name, a word counts less when the field is longer than the average of the searched pages (b = 0.75). The weighted counts of all fields are added before the curve that flattens repetition (k1 = 3).
2. **The best `asked_as` line, times 2.** A line gets the rarity of each query word in it, and less the longer it is; the parts of a camelCase word count for its length. Only the best line counts here. The other lines still add their pairs and a little as text.
3. **Pairs.** Two query words side by side that also stand side by side in the title, the description, a heading or one `asked_as` line add the rarity of the pair.

- **Variants.** A word with the same English stem (`migrate`, `migration`), or a longer word that starts with a query word of four bytes or more, counts half. Plurals are the same word.
- **Rarity** comes half from the pages that pass the filters and half from all pages that the switches let in, so a word that is common in one project but rare elsewhere keeps some weight.
- **Ties** go by path. Scores are rounded to a billionth. Scores of two searches cannot be compared.
- **Index size.** The index holds the words of each field, the pairs and the `asked_as` lines. For 2,793 pages it is 12.3 MB and a search takes about 28 ms of processor time; for 312 pages with `asked_as` it is 2.0 MB and about 7 ms. A file of another version is built again by the next command.

## Where things are

`main` runs the commands, and `commands` holds the table of commands and options, from which the parser and the help are made. `header` changes the header of a page. `start` makes a wiki and a new page. `settings` reads `wiki.yaml` and the file that names the default wiki. `plain` writes the text for a terminal. `vault` lists files and names places. `note`, `page` and `markdown` read a page. `words`, `index`, `sync` and `find` are the search. `match` and `links` handle paths. `show` prints a page. `github` and `sessions` search outside the wiki, and `places` holds what they share. `check` and `secrets` hold the rules. `git` holds the queue of changes for Git, commits them and reads old versions. `write` holds every change to a page and the whole life of a suggestion. `move` gives a page another place and repairs the links. `skill` prints and installs the skill; `skill_files` holds its texts, and `node skill.mjs` makes that file from `../skills/wiki/`. `generate` makes the generated lists. `system` holds what differs on Windows. All files end in `.blood`; tests of the code are in `*_tests.blood`.

Commands, output and limits are in [docs/commands.md](../docs/commands.md), and the page format in [docs/format.md](../docs/format.md).
