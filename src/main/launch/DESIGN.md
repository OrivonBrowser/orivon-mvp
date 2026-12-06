# Design notes: launch

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A private session may carry an extension, as a copy.** `private-extensions.ts` runs after the directory is made: for each
extension that is enabled and allowed in private windows in the opening profile, it copies the extension's folder, a
registry and a prefs file of just those, and the extension's own storage (the stores behind `chrome.storage`, its
IndexedDB, its service worker cache) from the default session and the tunnel profiles' sessions. The prefs are an allowlist
of today's fields, so a choice added later (a camera answer) stays in the profile until it is named. Never copied: anything
shared with websites (`Local Storage`, cookies, history, caches, service worker registrations), a `LOCK` file or a link. The copy
is asynchronous, six files at a time, because an extension can hold tens of megabytes (and Windows scans each file): the window
that asked for the private one stays responsive, and `ProfilesService` starts the process only when the copy is done. A
session that made its own directory (a start with `--orivon-private`) copies its extensions in `index.ts` once Electron is ready, before
any subsystem reads the folder. Every file is copied on its own, because Windows may hold one open in the opener: a store
that cannot be copied whole is dropped, so the extension starts blank there, rather than corrupt; an extension whose own
files fail is left out; nothing stops the window from opening. Opened from a private window, the copy is made from that
window's directory in the same way.

**A private session may carry an integration, as a copy.** `private-integrations.ts` runs where the extensions are copied (in
`ProfilesService` before the process starts, in `start-launch.ts` right after a session makes its own directory, so the verifier's before-ready reader finds the copy),
and does so synchronously, because it copies a few small files. For each installed integration that is not off and has its
'Allow in private windows' switch on in the opening profile, it copies the integration's rows into a new `installed.json`,
its record into a new `grants.json`, and the `codes.json` of its own principal (`grants/<principal hash>/`). Never a
site's code grants, not even the offering site's, and never an integration whose switch is off, whose answer is not given,
or all of whose rows are off. The new `installed.json` also names, in a `handBack` list, each exclusive group whose active
installed row stayed behind, and in a `leftOut` list each installed Account the person did not allow there (the window says it is not available), and is written for those alone when no integration is carried; the session hands only those
groups to their idle built-in (`../integrations/README.md`). The order and state of the built-ins travel with the preferences (`integrations/builtins.json`,
in `SNAPSHOT_FILES`), with each built-in's own answer to the same switch. Every integration is copied on its own: one whose
code grants cannot be copied is left out and logged, and when the files that list the rest cannot be written none is carried over;
nothing stops the window from opening. The session reads those copies once and keeps every change in memory
(`../integrations/README.md`). Opened from a private window, the copy is made from that window's folder in the same way. The copies do not stay as they were taken: the folder they came from is recorded in `integrations/private-source.json` (for a window opened from a private one, the profile the first copy came from), and the session looks at that folder every two seconds (`../integrations/private-follow.ts`), ending a copy whose original was removed, switched off or no longer allowed in private windows, and a copy's USB grant when the original's ended. It never gives anything back.

**The activation token does not cross.** The desktop gives a launched program a token so the window it raises may
take the focus. In this Electron the token is consumed before the main script runs, and the running browser's
`second-instance` argv holds none, so a private session started from a launcher action cannot be passed one
(`docs/open-questions.md` A386).

**A second start does not read the `orivon:` links it carries; the running browser does.** Which names open is the registry's
answer (a name resolver of `.eth` on the integration path, a claimed scheme), and a second start is a process that stops at
once, with nothing installed: reading a link there names none, so a request it handed over opened nothing for a `.eth` link.
`readLaunchRequest` reads the links of the second start's `argv` where the registry is, beside what the request carries, and
an address both read opens once.
