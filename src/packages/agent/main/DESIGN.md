# Design notes: the browser's half of the agent package

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

The browser writes the new storage from a page of its own rather than handing the agent's page a file to import: the agent's pages ask the
network for nothing, their own origin included, and keep it that way. The old storage is cleared only when the records read back from the
new one are the records read from the old one. A conversation the new address already holds is kept; a workspace or counts it already holds
that differ stop the move, and the old data stays.

"Delete its data" and the removal of the agent delete what is still at the old address, whatever became of the move (`remove` in `carry.ts`): nothing else reaches it, and
once the new storage is empty the next start would bring it back. The state file then says the move is done.
