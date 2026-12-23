# `src/main/sessions/`: design notes

## An app is asked for a website's permissions

An app's permissions from its manifest are answered by its grants; every other name a per-site asker owns, and
notifications, are asked of it as of any website, with the same stored answer
([ADR-0133](../../../docs/decisions/ADR-0133-an-orivon-permission-takes-no-ordinary-web-function-away.md)). A website that
later becomes an app keeps the answers it was given: they are the person's about that origin, and the manifest adds
permissions without replacing them.

## A click on a notification, and `window.focus()`

The system tells the page of the click and main of nothing, and the page's `window.focus()` reaches nobody, so the
page's own world holds the first half of the rule (`../../preload/notification-focus.ts`: a trusted click on a
notification it constructed, within a second) and `notification-focus.ts` here the rest: a tab's top page, on a site the
person lets notify, once a second. A compromised renderer could ask without a click; it gets its own tab shown, on a
site already allowed to interrupt. A service worker's notification is not covered: Electron shows none.
