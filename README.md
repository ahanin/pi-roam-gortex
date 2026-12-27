# Gortex

A [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam) plugin that shows what
[Gortex](https://github.com/zzet/gortex) does across your sessions, live: how much it kept out of the agents' context, in tokens and in
money, which agents, models and tools that came from, and how its daemon and index are doing.

It is no part of Gortex and not made by its authors. It doesn't give agents Gortex's tools: add Gortex to Pi as an MCP server for that.

<img src="docs/pane.png" width="390" alt="The Gortex pane: money saved, six agents on a timeline with what each saved, the savings by model, and the folders agents are connected from">

## Install

1. In Pi Roam, open **Plugins → Add plugin**.
2. Paste this GitHub address to install the latest commit on the default branch:

   ```text
   git:github.com/ahanin/pi-roam-gortex
   ```

3. In a session, click **+** beside Chat and choose **Gortex**.

<details>
<summary>Other install options</summary>

The default branch may include unreleased changes. To pin a release, use `git:github.com/ahanin/pi-roam-gortex@v0.4.0`. For npm, use
`npm:pi-roam-gortex`; if that says `npm isn't available to this Pi`, the Node your Pi Roam runs on comes without npm: use a GitHub address.

From a terminal, run either command:

```sh
pi-roam plugin install git:github.com/ahanin/pi-roam-gortex
pi-roam plugin install npm:pi-roam-gortex
```

</details>

It needs:

- Pi Roam 1.10 or newer 1.x.
- Gortex on the machine Pi Roam runs on, its daemon running, and in Pi's `mcp.json`. Developed against Gortex 0.64.14.
- You as an owner of the Pi. Nobody else sees anything of it, since it names every session.

## Where it shows

- **The pane:** in a session, open the **+** menu beside Chat and pick **Gortex**, or run **Show Gortex** from the command menu.
- **The sidebar:** a small block at its bottom shows today's savings, tokens sent and rate, for the session on the page, its
  repository or all. A press on the figures shows more, a press on the title folds it. **Hide Gortex from the sidebar**, in the
  command menu or at the end of the pane, puts it away.
- **Under the composer:** one line says what Gortex saved in the session today. A press opens the pane.

<img src="docs/sidebar.png" width="670" alt="The block at the bottom of the sidebar, and the figures of the session in full beside it">

## What it shows

- **This session | Repository | All:** the session the pane is in with its subagents, every session in the same repository, or every session.
  The repository is that of the session's folder; its worktrees count as one with it, and which Pi project a session is in doesn't
  matter. **Repository** can be chosen once Gortex indexes the folder.
- **Tokens | Money** switches every savings figure. Money counts each call at the price of the model that made it, for uncached input, as Pi
  counted it on that reply. Calls of an unknown model are left out of it, and the pane says how many.
- **Agents**, sessions and subagents, by name, the last used first. A press opens the conversation; hovering shows how it was asked to
  start, its models and its folder.
- **By model | By tool call:** what each model's calls and each Gortex tool saved, and how many file reads returned the whole file.
- **Connections and engine:** the folders agents are connected from, the index, calls running, memory and disk. Each repository's git
  worktrees are listed under it with their branch and files, and whether Gortex serves their own state yet. Where the session works is
  in bold.

**Saved is an estimate, Gortex's own:** the size of the files an answer stood in for, minus what it returned. With prompt caching or a
subscription the bill drops by less than the money shown. How often agents read files without Gortex isn't counted.

## Indexed and not indexed

Gortex answers only in folders it indexes. The chain link at the top of the pane says whether the session's folder is one, and changes it:

- **Index this folder** has Gortex index the folder's repository (`gortex track`). A linked worktree is served through its main checkout, so that is
  what gets indexed. Gortex finds worktrees made later by itself. An agent that was at work before may need to be told that Gortex answers now.
- **Stop indexing** drops that index (`gortex untrack`), after asking: every session in the repository and its worktrees loses it.

## Gortex first

In an indexed folder, agents have to use Gortex before they read files otherwise. They are told so in their prompt, and a `read`, or a `cat`,
`sed -n`, `grep`, `rg` or the like in `bash`, of a file Gortex indexes is refused with the call of Gortex to make instead. That holds for
subagents and for calls from scripts.

It falls back by itself. The same call goes through once the agent tried Gortex for that file or search, or Gortex failed. These always
go through:

- files Gortex doesn't index, pictures, and `SKILL.md` files;
- edits, git, builds and tests, and any command too involved to be sure of what it reads;
- everything while Gortex doesn't answer, and for an agent that doesn't have its tools.

It guides agents and doesn't lock files away: a script of its own can still read them. **Stop requiring Gortex**, at the end of the pane,
turns it off for every session.

## How it works

While a page shows it, it reads Gortex's ledger, `~/.gortex/sidecar.sqlite`, every 3 seconds without ever writing to it, and asks
`gortex daemon status` and `gortex repos` every 15. A worktree's files are counted with `gortex files`, again only once it changed. It never starts the daemon.

The ledger knows the time of each call, but neither its agent nor its model. So each session's worker reads the session's own transcripts and
tells the server when a tool call that reached Gortex ran, and on which model; the two are joined by time. Where agents called at the
same moment, the connection's other calls decide, else the call stays unknown. An agent that no transcript tells of is named by its
folder.

The ledger names the repository of nearly every call, which is what **Repository** counts. A call without one counts for that
of its connection's folder, or for the only one that connection's other calls name.

A session tells of its past once its worker runs. If older calls show as **Unknown model**, open their session.

**What it keeps**, in Pi's own database: when each Gortex call ran, on which model and at what price; each conversation's name, folder
and the first 300 characters of its opening message; and the folder of each connection. It sends nothing anywhere.

**What may break it:** the ledger's layout and how connections are named are Gortex's internals, and Pi Roam has no extension point at
the bottom of its sidebar. A release of either may need one of this plugin.

## Develop

Needs Node 26.15.1 or newer.

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

The test in a real browser runs when asked, over invented data and a stand-in for `gortex`:

```sh
PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=/path/to/chromium npm test
```

With `GORTEX_SHOTS=docs` it also makes the pictures above anew.

To run your checkout, `pi-roam plugin install <its folder>`, and **Apply** on the Plugins page after an edit.

| File | What it does |
| --- | --- |
| `contract.ts`, `feed.ts` | what the page gets, and what the sessions' workers tell |
| `server.ts`, `watcher.ts` | one watcher for every page: when to look |
| `use-repository.ts` | the repository of the session on the page |
| `ledger.ts`, `gortex.ts` | reading Gortex's ledger, its daemon and its repositories |
| `worker.ts`, `calls.ts` | finding Gortex calls in transcripts, and whose a ledger entry is |
| `summary.ts` | the sums by period, agent, model and tool, with no I/O |
| `shell.ts`, `guard.ts` | what a command reads, and whether it goes through |
| `guard-worker.ts`, `guard-server.ts`, `guard-contract.ts` | the gate at the agents, what Gortex indexes, and the switch |
| `folder.ts`, `folder-link.ts` | having a folder indexed and letting it go |
| `call-store.ts`, `folders.ts` | what is kept |
| `web.tsx`, `overview-pane.tsx`, `connect-view.tsx` | the pane |
| `sidebar-block.tsx`, `rail-slot.ts`, `session-chip.tsx` | the sidebar's block, its place, and the line under the composer |
| `choices.ts`, `format.ts` | what a person chose to see, and numbers as they show |

## Release

1. Say what is new in `CHANGELOG.md`, under `## [<version>]`, and commit.
2. `npm run release -- <version> --dry-run` checks everything and changes nothing.
3. `npm run release -- <version>` writes the version into `package.json`, `plugin.json` and this file, commits, tags, pushes, and publishes
   to npm, which may ask you to confirm. After a failure, the same command goes on where it stopped.

It needs `npm login`, and push access to the repository. With `CHROMIUM_BIN` set it runs the browser test too.

## License

[MIT](LICENSE)
