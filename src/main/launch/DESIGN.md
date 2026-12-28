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

**A package's preference files.** A package keeps the person's choices for it in `package-preferences/` of the profile's directory, and a private session starts with a copy of the files the packages' listings name (`PacketListing.preferenceFiles`), so a choice such as a lookup service Off holds in a private window as the settings do. Only a listed name is carried: a file nobody listed may be a key or a history, and a session carries what it copies away from the profile. A listed file that is a link, a folder, a pipe or over its bound, a folder that is a link, or a name that is not a plain file name, refuses the window: a session that started without it would read the package's default where the person chose otherwise. On Linux and macOS each file is opened without following a link and checked by the descriptor it was opened as, so one swapped for a link or grown after the check is refused too; on Windows, which has no such flag, a link is refused only by the check before the open, and a link swapped in between is followed. A file with a second name (a hard link) is copied like any other and counted in one log line, since its bytes cross no boundary: they go into the same user's own folder, within the bound. A private session changes its own copy, in its own directory, so a private window opened from that one starts from it, and never the profile's. The list is data of the build's packets, which `start-launch.ts` cannot load (a second start of a running profile exits before the rest of the browser is loaded), so a session it makes for itself is given its files by `index.ts` once the packets are loaded, and one another browser made is given them by `profiles-service.ts` through the list handed to it.

The scheme of a link an installed or a built-in protocol integration serves is read when the link is, since it comes and goes while the browser runs: a link on the command line of the first start, read before the registry exists, names no such scheme; the same link handed to a running browser does.

**A second start does not read the `orivon:` links it carries; the running browser does.** Which names open is the registry's
answer (a name resolver of `.eth` on the integration path, a claimed scheme), and a second start is a process that stops at
once, with nothing installed: reading a link there names none, so a request it handed over opened nothing for a `.eth` link.
`readLaunchRequest` reads the links of the second start's `argv` where the registry is, beside what the request carries, and
an address both read opens once.
