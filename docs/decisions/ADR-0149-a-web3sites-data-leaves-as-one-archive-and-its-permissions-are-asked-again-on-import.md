# ADR-0149: A Web3site's data leaves as one archive, and its permissions are asked again on import

- **Status:** accepted
- **Date:** 2026-10-26
- **Type:** architecture
- **Decided by:** owner (Export is one versioned archive of the files, the browser storage while no tab of the site is open, the permissions and a reference to the offline copy), AI recommendation accepted by default (the layout and the import rules)

## Decision

Export writes one zip file, `orivon-site-export/1`: a manifest `orivon-export.json`, the site's files under `files/`
and, when no tab of the site is open and no worker of it runs, a copy of its browser storage under `storage/`
([the storage ADR](ADR-0151-one-sites-browser-storage-is-copied-through-a-hidden-document-of-its-own-origin.md)). The
manifest lists the permissions the site holds as data, and a reference to the copy Orivon keeps for offline use, never
its code. The layout, the limits and the rules for growing it are in
[`docs/architecture/site-export-format.md`](../architecture/site-export-format.md).

Import follows these rules:

1. A plain folder fills the site's files folder and nothing else.
2. An Orivon export is read whole first: the manifest, every entry name and every size are checked against the limits
   before anything changes. Another major version, or a manifest naming a different origin than the site it is imported
   into, is refused with the reason.
3. Files and browser storage replace what the site has, and only while no tab of the site is open.
4. Permissions travel as data and are never granted from a file. Each list in the archive is put to the person again as
   a question, as a first visit puts it, and only what is answered yes is granted. A permission list a reader does not
   know is reported and ignored, and a list added later follows the same rule.
5. The reference to the offline copy is shown, not followed: nothing is fetched or run because an archive names it.

## Context

A person moves a Web3site's data to another profile or machine, or keeps a copy before deleting it. The data lives in
four places: a folder of files, browser storage, a list of permissions and a pinned copy of the site's code. An archive
that carried the permissions as grants would let a file made by anyone give a site access the person never agreed to,
and one that carried the code would let it replace the code the person trusted. The format will have to grow: a later
kind of permission has to be addable without breaking a reader that already exists.

## Alternatives considered

- **A folder instead of a file.** A folder cannot be sent or attached as one object, and its parts can be changed
  separately; a zip opens in every system's own tool and is one thing to check.
- **The browser's raw storage folder.** It is tied to the Chromium version that wrote it, covers only sites with a
  partition of their own, and cannot be checked before it is used.
- **Granting the permissions silently on import.** It would be the only way to restore a site to exactly how it was, and
  it would make the file a way to grant access. The question costs a few presses.

## Reasoning

The major version in `format` gives a reader something to refuse; the rule that a reader ignores what it does not know
and grants nothing from it is what lets a later writer add a list without breaking an older reader or arming it.
Storage is left out while a tab is open because an open page holds its databases and writes while they are read, so the
copy could never be said to be one moment of the site's data. The zip is built in memory so that the file appears whole
or not at all, and the 1 GiB cap keeps a machine that crashes under load from running out of memory.

## Consequences

- A site that keeps more than about 1 GiB cannot be exported; Open folder copies its files.
- An export made while the site is open or still running in the background has no browser storage. The panel says so and
  says what to do.
- Restoring a site takes the install question again for its permissions. A person who declined something at install sees
  it declined in the file, and the question still offers it.
- An older reader meets a newer archive of the same major version without harm: it reports what it skipped.
- Import is one button in the panel of a row. It first asks whether the person holds an export or a folder; the rules
  above are what `src/main/web3site-data/` does with each.

## Reversibility

- **Cost to reverse:** moderate. A reader has to keep reading `orivon-site-export/1` for as long as an export made with
  it can be imported.
- **What would make us revisit:** a site data set that regularly passes 1 GiB (a streaming writer would replace the
  in-memory zip), or a permission that cannot be asked again without the site.
