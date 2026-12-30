# ADR-0300: A package's page may show sites under its declaration's grant

- **Status:** accepted
- **Date:** 2026-12-30
- **Type:** architecture
- **Decided by:** Owner (a package's page embeds a service's own checkout); AI recommendation for how
- **Relates to:** [ADR-0039](ADR-0039-an-app-may-show-a-site-inside-its-own-page.md), [ADR-0047](ADR-0047-an-app-shows-pages-it-serves-itself-and-hears-a-shown-page-s-popups-and-downloads.md), [ADR-0232](ADR-0232-integrations-come-in-packages.md)

## Context

A package's page (`orivon://integrations/GUI/<name>`) is drawn in the sealed session of the declaration it names
(`package.guiHost`, ADR-0232). A service's settings page often needs the service's own checkout or sign-in, such as
a VPN service's checkout. These refuse to be framed (`X-Frame-Options`). A link to a tab loses the connection
between what the person did there and the integration.

## Decision

1. **A package's page may hold `<webview>` elements while the declaration that draws it is granted `web.embed`**, as
   an app's tab may (ADR-0039). Without the grant the element is inert.
2. **What it shows is judged by that declaration's own grant**, never the offering site's: an integration is never its
   site. Main records the holder of the page before it loads.
3. **The shown pages run in a session of their own, named by the declaration's principal**: apart from the package
   page's sealed session, the site's and ordinary browsing. It is kept in memory until Orivon quits, since Chromium writes
   a page's storage to the disk as it stands and a sign-in may be in it. It is emptied when the integration is removed.
4. **They leave by the way the integration's own host leaves.** Where that is direct they follow the browser, so a
   tunnel over the whole browser is never bypassed. They end when that way moves and when the integration is switched off.
5. **The page hears `orivon-popup` and `orivon-download` as an app does (ADR-0047).** It is not given
   `setEmbedScript`: it uses the element's own methods (`executeJavaScript`, `loadURL`).

## Alternatives considered

- **Open a tab:** what a link does without this. The person pays in one place and the integration learns nothing.
- **Let a frame ignore the site's refusal to be framed:** it removes a protection of that site for everybody.
- **Give the page the site's own grant:** an integration is not its site.
- **A dashboard-style tab that runs as the site:** it holds the site's grants and shares no storage with the
  integration's host.

## Consequences

An integration that shows a site can read and change what that page shows, as an app can, so the grant carries the
same warning. The package page is one more holder of the embed surface, and the threat is T42 in the security model.

## Reversibility

Cheap for the browser: the view's `webviewTag` and the recorded holder. A package page that relies on it would stop
showing its site.
