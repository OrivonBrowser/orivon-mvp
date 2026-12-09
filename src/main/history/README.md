# `src/main/history/`: the pages that were visited

**What lives here.** The record of pages a person has reached, kept on this computer. `history-store.ts`
is the interface (and the store that keeps nothing), `sqlite-history-store.ts` keeps it in one file,
`history-schema.ts` is that file's shape and its migrations, `history-list.ts` the listing and search,
`history-suggest.ts`, `history-favicons.ts`, `history-order.ts` and `history-import.ts` what the address bar,
the History page and the importer read and write through the same database,
`open-history.ts` opens that file and falls back to the null store when it cannot be used,
`history-service.ts` applies the person's two settings (whether to remember, and for how long),
`attach-history.ts` and `install-history.ts` write down each page a tab reaches (a local file by its path, a file with a host not at all), and
`history-ids.ts` and `history-actions.ts` what it may do to rows it names by id (open, copy, forget,
bring back a closed tab), `favicon-host.ts` the key an icon is kept under, and `history-domain.ts` what the
History page may ask, and the schemes and domains its list tells the page to badge (read from the installed integrations by the caller, never here).

**What it depends on.** `node:sqlite` (Node's own, so no native package: Rule 8); `electron` (the
recorder, on `WebContents`); [`../settings/`](../settings/) (the two settings);
[`../storage/`](../storage/) (the debounced write); [`../../protocols/builtin.ts`](../../protocols/builtin.ts)
(a protocol page is kept under the address the person sees); [`../pages/internal-ipc.ts`](../pages/internal-ipc.ts)
(the shape of a page's domain); [`../shell/window-registry.ts`](../shell/window-registry.ts) (type only).

**What it must never import.** [`../shell/tabs.ts`](../shell/tabs.ts): the recorder finds tabs through the
window registry. [`../../renderer/`](../../renderer/) code.

**Owner stream.** `shell`.

**Electron dependence.** The store, the service and the domain do not depend on Electron and would outlive
a change of the engine beneath it. The recorder (`attach-history.ts`, `install-history.ts`) is tied to it.

## Design notes

**Behind an interface because `node:sqlite` is experimental.** Node ships it unflagged from 22.13 and marks
it experimental; the rest of the shell speaks to `HistoryStore`, so replacing the file format is a change to
one class. Tests load it under Vitest on the host's Node, which is why `engines` starts at 22.13.

**A new file is built in one commit.** `migrate` runs every step a file needs inside one transaction, `user_version`
included: a file at version 0 reaches `SCHEMA_VERSION` with one commit, where building it statement by statement made
about eight, each syncing the write-ahead log (opening the history on a first start took about 190 ms on a hosted
Windows runner that way, and about 105 ms in one transaction). A step that fails leaves the file at the version it
had. `PRAGMA journal_mode = WAL` is set before it, since that cannot change inside a transaction.

**A visit is a row, and so is a page.** Each time a page is reached adds a row to `visits`, and the page
keeps a count and its last time. Forgetting a range of time then removes the visits in it and the pages that
have none left, and a page visited on both sides of the range stays, with a count that is right.

**Writes wait half a second.** A page that redirects twice is one transaction. Reading flushes what is waiting
first, so a list is never behind, and quitting flushes it (`DebouncedWriter.flushAll`).

**A page cannot make the list grow without bound.** A change of address inside a page is kept at most once a
second per tab, and past 100,000 pages the ones visited longest ago go. A write that fails (a full disk, a damaged
page) is reported and dropped rather than raised: it happens inside event handlers, where a throw ends the browser.

**A typed address is counted behind its visit.** `markTyped` is queued like a visit, and one for a page not yet
recorded waits up to a minute for it, since the visit is written after the page commits.

**Icons live in a table of their own, by host.** An icon is shared by every page of its site, and it is forgotten
in the same transaction that forgets the site's last page (`remove`, `removeMany`, `removeRange`, `clear` each prune),
so clearing history leaves no list of sites behind. An icon passes the same image check as a bookmark's, is kept only
up to 8,192 characters, and at most 2,000 sites keep one (the ones refreshed longest ago go). The prune asks, for
each icon, whether any page address starts with `scheme://host/` or `scheme://host:` through the `url` index, so its
cost follows the number of icons and not the number of pages (2 ms for 1,500 icons over 100,000 pages). Tabs offer
their icon on every state push, so `HistoryService` remembers what it last offered per host and forgets that
whenever pages are forgotten.

**Most visited and by title page by offset.** They have no cursor a `list` call could continue from, so `listOrdered`
takes an `offset` (capped at 100,000) and breaks every tie by id, which keeps a page boundary from repeating or
skipping a page. A page with no title sorts last by title. A page of 50 from offset 50 of 100,000 pages took 8 ms
by visits and 10 ms by title, so no index is kept for either order. A search in either order is the `LIKE` match
`list` falls back to.

**Ids and icons travel as one JSON array** (`json_each`), so the statements that look up or forget rows by id or
icons by host are prepared once, in the constructor, whatever the number of ids.

**Forgetting overwrites.** `secure_delete` is on, and clearing or removing a range empties the write-ahead log (and
clearing rewrites the file), so an address a person cleared is not left readable in it. That is not a claim about
what the disk itself keeps.

**Search of three characters or more probes an FTS5 trigram index**, an external-content table over
`pages(title, url)` kept in step by triggers on `pages` -- including the bulk `UPDATE`/`DELETE` `removeRange` runs,
since SQLite fires the same row-level triggers for those. A sparse term (most searches) is read through that
index; a dense one, at or above `searchDensityLimit` matches -- a common substring like `https://` -- falls back
to the plain `LIKE` scan instead, which walks the last-visit index and can stop after one page rather than
gathering every match first. A search under three characters, too short for a trigram to resolve, always takes
that `LIKE` path. `[...search].length` decides which side of that threshold a search falls on -- Unicode
characters, not UTF-16 code units, so a two-character emoji-plus-letter query is not miscounted as three.

**LIKE is the one definition of "matches"; FTS5 is only an accelerator for it.** MATCH folds Unicode case,
where LIKE folds only ASCII, so the two would otherwise disagree on a search like `'école'` against a title
holding `École`. The FTS path's query ANDs the same `LIKE` condition onto the rows MATCH narrows to, so a
search returns the same rows whichever path answered it. Every statement `list`, `count` and the rest run more
than once is prepared once, in the constructor, and reused. The index is built by the
v1-to-v2 migration, which `rebuild`s it from every row already in `pages` -- measured at 1.9s for a full
100,000-page history.

**FTS5's own `secure-delete` is on**, set once in that same migration and persisting across every later reopen:
without it, forgetting a page's ordinary FTS5 delete only tombstones its posting, leaving the trigrams it once
held in already-allocated index pages that `secure_delete`/VACUUM on `pages` itself cannot reach. With it, the
per-row path costs roughly 0.33ms per row deleted, fine for `remove` but not for forgetting many at once.

**`remove`, `removeRange` and `clear` share one bulk-delete path** for that case: when the rows to delete are
large enough against what remains (`BULK_DELETE_ROW_RATIO`; `clear` always qualifies), one transaction drops
the FTS5 index and its triggers, deletes at plain SQLite speed, then rebuilds the index (`FTS_INDEX_DDL`, the
same DDL the v1-to-v2 migration uses) from what is left, at roughly 0.019ms per remaining row -- `secure_delete`
zeroes the dropped table's freed pages exactly as it does a per-row `DELETE`'s. Measured on 100,000 rows:
`clear` in ~0.3s (35-47s per-row); `removeRange` of 10,000 in ~0.6-1.6s (3.5-6s per-row); a 90-day-retention
`prune` (itself a `removeRange`) of 50,000 in ~0.6-1.2s (~20s per-row).

**`trim` forgets differently: per-row, with secure-delete switched off for just that delete.** It runs
automatically, on the navigation path, whenever the history is full -- not because a person asked to forget
anything -- so it is not worth either the bulk path's index-drop-and-rebuild cost or the per-row path's
secure-delete cost on every few thousand new pages; a trimmed page's index entries are removed only once FTS5
next merges its segments on its own, where everything `remove`, `removeRange`, `clear` and `prune` forget is
erased from the index at once.

**A file that cannot be used is left alone.** If the database is damaged or from a newer version, history is off
for that run and Settings says why; the file is neither deleted nor replaced, so nothing a person could recover is
destroyed by a bad start.

**What is a visit.** A top-level navigation that committed, of an `http`, `https`, `ipfs` or `ipns` address or of an address in a scheme an integration claims, in a
tab that is not the new-tab page or one of the shell's own, and whose response was not an error. A `.eth` name
and an `ipfs://` page are kept under the address the person sees, not the address that serves them.

**Older than the retention is removed shortly after the start** (`../startup/after-start.ts`), and again whenever the choice changes. The default of 90 days is
provisional (`open-questions.md`).
