# `src/main/self-update/install/`: replace this copy with a newer one

**What lives here.** `createInstaller` (`installer.ts`) is the `UpdateInstaller` of `../auto-update-types.ts`: it says
whether this copy can replace itself, makes a downloaded package ready, and installs it when the last process of the
install closes. `at-start.ts` runs before the browser is loaded (`../../start.ts`). `ability.ts`, `place.ts` and
`names.ts` decide from facts alone; `waiting.ts` checks and installs the update that waits; `stage-beside.ts` is the
slow part done while the browser runs; `swap.ts` renames; `notice-window.ts` is the window of a start that runs an
installer; `command-line.ts` quotes for Windows; `folder.ts` is the shared folder; `list-check.ts` is the
signature check; `restart-marker.ts` brings the windows back after a restart; `machine.ts` is the only file that
starts a program.

**The shared folder** is `<registry folder>/updates/`, one for every profile and private session: `download/` (where a
download resumes, and where files of other versions are removed), `staged/` (the list, its signature and the package of
the update that waits), `ready.json`, `claim` (the one lock on updating), `in-use/<pid>.json` (one per living process
of this install), `installing.json`, `open-after` (what Orivon is started with after an installer) and `helper-exit`. Everything read from it is taken as written by anybody.

| Install | Made ready while running | Installed by |
|---|---|---|
| AppImage | a copy beside the file | one rename over it |
| unpacked (`install-linux.sh`) | extracted beside the folder, then flushed to disk | two renames; the old tree stays as `app.old` |
| macOS app | copied from the disk image beside the bundle, signature and Team ID checked, flushed | two renames |
| Windows installer | the `.exe` itself | the installer, run silently; `build/installer.nsh` starts Orivon when asked |
| `.deb` | the `.deb` itself | `pkexec` and `build/linux/orivon-install-update`, which checks everything again as root |

A Microsoft Store copy, a run from source, a package manager other than dpkg, a folder that cannot be written and a
Windows install for every user do not replace themselves (`ability`).

**When.** At `will-quit`, only if no other process of the install lives, `updates.check` and `updates.install` are on,
and not while the system ends the session for an installer. An update left by a run that ended without installing it is
installed by the next plain start (no address, no file, no private session). Before any install the list's signature,
the version (newer than the running one) and the package's hash are checked again; anything wrong discards the update.
An install that was started twice and did not take is not tried again; a `.deb` helper that found the system busy does
not count. A start that runs an installer (`.exe`, `.deb`) first shows a window saying so. While a Windows install runs,
the `RunOnce` value `OrivonUpdate` runs it again at the next sign-in if it is cut short. On a Mac, an app another account
is running is left until it closes.

**The `.deb`'s helper** takes one folder, copies the list, the signature and the package into a folder of root's own
and works on the copies alone. `com.orivonstack.orivon.update.policy` lets the person at the computer run it without a
password, and nobody signed in from elsewhere.

**What it depends on.** `../update-manifest.ts`, `../update-signing-key.ts`, `../update-test-seam.ts`,
`../github-release-version.ts`, `../../launch/`. `at-start.ts` and what it imports stay free of Electron and of the
browser's subsystems: every start loads them.

**Tied to Electron.** Nothing here imports it; the app, the quit gate and the facts come in.
