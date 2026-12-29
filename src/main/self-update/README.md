# `src/main/self-update/`: look for a newer release, fetch and install it, and tell the person

**What lives here.** Orivon updates itself: a release is read from `latest.orivonstack.eth` (or from GitHub, once the
person allows it), downloaded, made ready and installed when the browser closes. Only a release whose list of packages
one of the built-in keys signed is installed. A copy that cannot replace itself (Microsoft Store, a run from source, a
package manager other than our `.deb`, a folder that cannot be written, a Windows install for all users) is told of the
release instead and left to the person. `auto-update-types.ts` is the interface between the parts.

| Part | Files |
|---|---|
| When an update happens | `auto-update.ts` (the rules), `auto-update-deps.ts`, `auto-update-fetch.ts` (one try), `auto-update-state.ts` (what is remembered), `auto-update-view.ts` (the words) |
| Reading and downloading a signed release | `release-reader.ts`, `package-download.ts`, `update-manifest.ts`, `update-signing-key.ts` |
| Replacing this copy | [`install/`](install/) |
| Where the two come in | `update-parts.ts` |
| Telling the person | `update-notice.ts`, `update-check.ts`, `newest-release.ts`, `update-ask.ts`, `update-window.ts`, `update-pill.ts`, `updates-domain.ts` |
| Wiring | `update-check-runner.ts` (`createBrowserUpdate`), `install-update-notice.ts`, `update-schedule.ts`, `update-test-seam.ts` |

`github-release-version.ts` parses release tags and must not merge with the broker's version comparator (its header says
why). `release-url.ts` builds the release page address from fixed constants and a tag that looks like a version, and
holds the address of the newest-release name.

**The automatic update.** It runs once the browser is up, hourly, and when a setting is switched on, in every process
but a private session and a Store install. It is off when `updates.check` or `updates.install` is off. A kiosk updates
too and is never asked anything.

- The name is read at most every 6 hours, hourly after a failure. GitHub is asked how the name compares once a day.
- A newer signed release is downloaded, made ready and installed when the last process of this install closes. A broken
  download goes on from where it stopped at the next pass; one profile's browser downloads at a time.
- GitHub serves the release when `updates.github` is on and the name did not answer, or three downloads from it failed
  in a row, or GitHub's newest signed release is newer than what the name has and was published over 24 hours ago. When
  it is off the person is asked once per version, only if GitHub really has a newer signed release, and a yes sets it.
- Three failed tries of a version (a download from GitHub, making it ready, which waits 6 hours before the next, or
  too little free disk space, `shortOfSpace` in `package-download.ts`),
  an install that did not take after `MAX_INSTALL_ATTEMPTS` starts, and a full release still unsigned 3 days after it
  was published, make it the person's: the question below then offers the download pages. Until then the person is
  asked nothing about a version the automatic update is at work on.
- Switching the update off stops the download and forgets what was made ready.

**Settings.** `updates.check` (on), `updates.install` (on) and `updates.github` (off), under About, with what the update
is doing and "Restart now" when one is ready. The new-tab button then reads "Restart to update". While another profile or a
private window of the install is open a restart would install nothing: no restart is offered and the button opens
Settings, which says the update waits for every window. When only GitHub has a version and it is not allowed, the
button reads "Update Orivon" and a press asks about GitHub again.

**The notice.** For a copy that cannot replace itself, or a version handed to the person: once per version, in the window
in use, the question panel under the address bar offers "Download from GitHub" (the release page), "Download from
latest.orivonstack.eth" (the start page of that name) and "Not now" (about an unsigned release, only "Open
orivonstack.com" and "Not now"), and Settings and an "Update Orivon" button on the
new-tab page keep the release until the running version catches up. It is never an operating-system notification or
message box. With no window in use (minimised, hidden, behind the welcome screen or restore bar, another question open,
full screen, a kiosk) it waits. "Check now" in Settings looks at once, and the automatic update looks with it.

**Tied to Electron.** `update-check-runner.ts`, `update-window.ts`, `install-update-notice.ts`, `update-parts.ts`, the
fetches of `release-reader-runner.ts` and parts of `install/`. The rules (`auto-update.ts`, `update-notice.ts`,
`update-pill.ts`, `update-check.ts`, `updates-domain.ts`) import nothing from Electron and are tested with stand-ins.

**What it depends on.** `electron`, `node:fs/promises`, `node:path`, `node:crypto`, `../shell/question/`,
`../shell/window-registry.ts`, `../shell/shell-installers.ts`, `../pages/internal-ipc.ts`, `../settings/`,
`../os/install-default-browser-ask.ts`, `../os/windows-store.ts`, `../route/own-requests.ts`, `../diagnostics/`,
`../../broker/adapters/atomic-write.ts`, and for the parts above `../../loader/` and `../launch/`. The shell depends on
this directory in turn (`shell-services.ts`, `shell-installers.ts`, `index.ts`).

**What it must never import.** [`../consent/`](../consent/) or [`../install/`](../install/): a browser update and an app
grant are different questions, asked in different dialogs, under different rules.

**Owner stream.** `shell`.

**State.** `update-check-state.json` and `auto-update-state.json` in the profile; what is downloaded and ready is in
`updates/` in the folder every profile of the install shares (`install/`). Each profile is its own process with its own
files.

**What a report says.** Every step logs a line starting `[self-update]` into the log that `orivon://report` carries, and
a failure notes a problem in area `update`, once a run for each reason. The report's settings name the three switches,
and `browser.update` says idle, downloading, ready, asking or failed.

**Tests.** A test build alone reads `ORIVON_TEST_UPDATE_RELEASE` (a release tag for the notice),
`ORIVON_TEST_UPDATE_INSTALLER=record` (an installer that replaces nothing) and the source addresses and key of
`update-test-seam.ts`, and offers `__orivonDevUpdateCheckNow()` to run one look (`scripts/guards/dev-grant-absent.mjs`
keeps them out of an ordinary build). [`DESIGN.md`](DESIGN.md) says why the rules are what they are.
