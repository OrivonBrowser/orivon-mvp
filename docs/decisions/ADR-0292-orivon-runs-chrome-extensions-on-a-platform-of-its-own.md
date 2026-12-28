# ADR-0292: Orivon runs Chrome extensions on a platform of its own

- **Status:** accepted
- **Date:** 2026-12-26
- **Type:** architecture
- **Decided by:** owner

## Decision

The `chrome.*` APIs Electron lacks are Orivon's own code: `src/main/extension-platform/` in the main process,
`src/preload/extension-platform/` in extension pages and workers, and `src/preload/toolbar-actions/` in the toolbar.
This amends [ADR-0043](ADR-0043-chrome-extensions-run-on-electron-browser-shell-s-libraries.md) for that library alone:
`electron-chrome-web-store` (MIT) stays, and so does everything ADR-0043 says about the loaded copy.

## Context

Orivon is licensed under the [Business Source License](ADR-0237-orivon-is-licensed-under-the-business-source-license.md),
and a GPL-3.0 library cannot be combined into a program distributed under it. Extensions also carry Orivon's own rules
at each call: who sent it, what it may hold and what it may be told.

## Alternatives considered

- **The library's Patron License:** holds only while the Licensor sponsors its author.
- **Chrome extension support apart from the BSL program:** a second program to install and keep in step, for a feature
  every person arriving from Chrome expects to be there.
- **No Chrome extensions:** gives up content blockers and wallets.

## Reasoning

Owning the platform lets the licence be the browser's own choice, and puts every rule at a call in one place that
Orivon can read, test and change.

## Consequences

Orivon maintains the `chrome.*` surface itself, and follows Chrome's documentation for each behaviour, including the
ones extensions rely on without it being written down.

## Reversibility

- **Cost to reverse:** expensive. Every shell callback and check is written to this platform's interfaces.
- **What would make us revisit:** a maintained library under a compatible licence that lets Orivon check each call.
