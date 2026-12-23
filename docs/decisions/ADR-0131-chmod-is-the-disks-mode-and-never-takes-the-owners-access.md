# ADR-0131: chmod sets the disk's mode, and refuses one that takes the owner's access away

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** AI recommendation accepted by default

## Decision

`orivon.fs.chmod` sets the permission bits of the app's own files and folders on the disk, execute bits included. A
mode without the owner's read and write (and search, on a folder), or with set-user-id, set-group-id or the sticky
bit, is refused as `invalid`. `stat` answers `mode` on the app's own files, and never on what the user picked.

## Context

`git` reads the executable bit, and package installers and unpackers set it. The browser reads, lists, counts and
removes everything an app stores, so a file it cannot read would stay on the disk, uncounted or unremovable.

## Alternatives considered

- **Keep the asked mode beside the real one**, so that a read-only mode reads back. A second record for each path
  has to follow every write, rename and removal, survive a restart and count against the quota, and can disagree
  with the disk. Refusing says plainly what the browser does not keep, and an app that needs such a mode keeps it.
- **Adjust the mode silently** (`mode | 0o600`): `stat` would answer something other than what was set.
- **Keep execute bits off the disk and only remember them.** It needs the same second record.

## Reasoning

Whether a mode takes the owner's access away depends on what the path is, so the check and the change are made on one
open handle: looked up twice, a path the app renames in between has a file's 0600 land on a folder, which the browser
could then neither list, count nor remove.

The one new thing on the disk is a file that a site wrote and that the system would run. The files folder is inside
the browser's profile, in a folder a file manager hides by default; no part of Orivon opens or reveals a file there,
and the site that wrote it cannot run it. A person who walks there and double-clicks can still run it: macOS runs an
executable `.command` file in Terminal with no Gatekeeper question, since a file the browser writes is not
quarantined, and some Linux file managers run an executable script or launcher. Without the execute bit they would
not.

## Consequences

- A read-only file (git objects are written 0444) cannot be made through `chmod`.
- Windows has only a read-only mark, which every mode the call takes leaves off: it checks the same and changes nothing.
  `stat` answers 0o666 for a file and 0o777 for a folder, whose search bits the system leaves out: a program that
  copies a folder's mode has to be able to set the one it read.
- `chmod` is not on a picked folder, and the page's synchronous twin has it.

## Reversibility

- **Cost to reverse:** expensive (apps come to read the mode back).
- **What would make us revisit:** anything that opens or reveals an app's files outside the browser, or a capability
  that runs a program from them; then execute bits belong in a record and off the disk. **Provisional.**
