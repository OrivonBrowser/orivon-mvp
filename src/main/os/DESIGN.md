# `src/main/os/`: design notes beside the README

**Making Orivon the computer's app for a scheme an integration serves is one press, for one scheme.** The page of a protocol integration shows, for each
scheme its row in use serves, who opens that scheme's links on this computer and a button (`views/sections/system-app.ts` in the Integrations page). Nothing
registers at start, on an install or on an update: the one call that does is the `make` request of the `schemeApp` domain (`scheme-app-domain.ts`), which only
the Settings page's own frame can send. The request names a row, never a scheme: the scheme is read from that row's own declaration, and only when the row is
the protocol row that answers the scheme (the first that is on, when two rows are), an integration serves the scheme now to links another program hands over (the address table's claim, not one held for a single
site's pages) and it is a scheme (`isOfferableScheme`: lower case, letters, digits and `+ - .`). `http`, `https` and `orivon` are never offered: the
default-browser flow owns the first two and the third is the browser's own. A private session answers `unavailable` to both requests, as the default-browser
domain does.

**The host is the default-browser one, and the answer is read back.** `scheme-app.ts` asks `DefaultBrowserHost.isDefault` and `setDefault` for a scheme as
`default-browser.ts` asks them for `http` and `https`, so a run from source (without its own desktop entry) or an AppImage registers nothing, and a test build's
recording host (`default-browser-test-seam.ts`, which keeps one answer for each scheme other than the web ones) stands in for the system. A press registers,
waits `SETTLE_MS`, reads the system again and says what it holds: Orivon now opens the links, or the system did not take it, with the program that still holds
the scheme. No path is guessed at: Windows has no confirmation to hand the person for a scheme the way it has for a browser, so the same call is made and the
read-back tells whether Windows took it (*provisional*: written from the platform's documentation, unmeasured on a Windows or a macOS install). On macOS the
system takes only the schemes the installed app declared when it was built, and the build declares none beyond the web ones, so the control reports the
system's refusal there (*provisional*, the same runs owed).

**What a press changes, system by system, and how it is undone.** It replaces the program the system opens that scheme's links with, so the words before the press
say so and name the way back, the system's own settings. *Provisional* on each system, written from its documentation and unmeasured on a real install.
- Windows: Electron writes the per-user class key `HKCU\Software\Classes\<scheme>`: its default value, the `URL Protocol` value and a `shell\open\command` of
  `"<exe>" -- "%1"` (the `--` ends the switches, as every URL command of the installer does). It writes over what that key held, so the other program's own
  per-user command is gone and choosing it again in Settings brings it back only if it registered itself there; its installer may be needed.
- Linux: `xdg-settings set default-url-scheme-handler <scheme> orivon.desktop` (`orivon-source.desktop` for a run from source with its own entry), which records
  `x-scheme-handler/<scheme>` for the user in `mimeapps.list`; the way back is any other app chosen for that scheme in the desktop's settings.
- macOS: the handler LaunchServices keeps for the scheme, which the system takes only for a scheme the installed app declared when it was built.

**A class key that is not a URL scheme's is never written over.** Windows keeps URL schemes and file types in one place, `Software\Classes`, and the grammar
of a scheme a protocol declares also spells `exefile`, `folder` or a browser's own class. Before offering the control the Windows host reads both hives
(`mayRegister`, over `windows-scheme-class.ts`): a key of that name that lacks the `URL Protocol` value, or one that cannot be read, answers *kept* and the card
says the computer keeps its own app for those links; a name that is a known file class is refused the same way on every system before any call to the system.
Where no class of the name exists the press goes on. A read of who holds a scheme on an installed Linux build runs `xdg-settings check` apart from the main
thread, as the source run does, since the report and the page ask for many schemes.

**Removing or turning off the row leaves the system's choice alone**, which the words before the press say. Links of that scheme that arrive afterwards are
dropped as any other scheme's are, since no integration serves it; the count in the report keeps counting only the schemes served now.

**A link the computer hands over is read as the target of an `orivon:open` link is.** `openableSchemeLink` (`../launch/orivon-link.ts`) takes `<scheme>://<name>/<path>`
through the same checks (the claims of the address table, the shape of the name and its qualifier, a path that does not climb) and the same served address,
whether it arrives as a command line's operand (Linux and Windows, in a second start or the first) or as macOS's `open-url` event (`open-url.ts`); every
other scheme is dropped. Nothing a page supplies reaches a command line or a file path: the only text handed to the system's tools is a scheme that passed
`isOfferableScheme`.

**The report counts, and names nothing.** `browser.systemSchemeApps` is how many of the schemes served now the system opens with Orivon (`countSchemeApps`,
read through `diagnostics/scheme-apps-hook.ts`): a count, never which scheme or program. A system that cannot say counts none.
