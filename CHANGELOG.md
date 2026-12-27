# Changelog

## [0.4.0]

- The pane lists the git worktrees of each repository Gortex indexes, under it: branch, files, and whether they are ready. The repository
  or worktree the session works in is in bold.

## [0.3.0]

- **Repository**, between **This session** and **All**, in the pane and in the sidebar: the savings of every session in the repository
  the session works in, worktrees included.
- A session's folder is **Indexed** or **Not indexed**, no longer "Connected" or "Disconnected": agents can be connected to Gortex in a folder
  it doesn't index. **Index this folder** and **Stop indexing** change it.
- The block in the sidebar says **Session** for "This session".

## [0.2.0]

- In a folder Gortex indexes, agents have to use Gortex first: a plain read or search of an indexed file is refused, with the call to make
  instead, until Gortex was tried for it or failed. They are told so from the start. The switch is at the end of the pane.

## [0.1.0]

The first release.

- The Gortex pane: savings in tokens or in money at the price of the model that made each call, for six periods, for the session or for all.
- Agents by name on a timeline, linked to their conversations, with a card on hover; savings by model and by tool call.
- A block at the bottom of the sidebar, and a line under the composer.
- Connecting a session's folder to Gortex, and disconnecting it.
