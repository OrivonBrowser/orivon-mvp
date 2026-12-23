# ADR-0137: a watched folder is read by asking, and on Linux keeps one system watch for each folder

- **Status:** proposed
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
`DirectoryHandle.watch` is built on Node's `fs.watch`. The broker keeps each changed path once between two readings, and
the page asks for them with a call that waits (`fs.watchNext`), only when its stream is read. On Linux the broker keeps
one watch for each folder, counted against `LIMITS.watchedFolders` for an app and against a quarter of the system's
inotify supply, at most 32,768, for all apps together. On macOS and Windows a tree is one system watch.

## Context
An app that shows a folder has to learn of other programs' changes without listing it again and again. Every program of
a Linux user shares one supply of inotify watches, and Node's recursive watch takes one for every folder with no bound.

## Alternatives considered
- **Node's recursive `fs.watch` on Linux:** no bound, so one large tree can leave the person's editor with none.
- **Pushing changes over a port as they happen:** a page that does not read would have them piling up, and it would need
  a new message type in the contracts for a stream that carries a few paths a second.
- **A watching library:** a new dependency, most of them native, for what `fs.watch` already does.

## Reasoning
Asking when read gives backpressure for free: what is kept is bounded by one set, whatever the page does.

## Consequences
An app under Linux can be refused `limit` for a large tree and has to list it instead. On macOS and Windows a
recursive watch counts as one, so the contract's sentence that folders below are counted holds on Linux only.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** apps meeting `limit` on trees people really pick.
