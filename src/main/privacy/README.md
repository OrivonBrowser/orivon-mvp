# `src/main/privacy/`: what the browser keeps, and what it lets out

**What lives here.** Two jobs. Forgetting: `clear-data.ts` does "Clear browsing data": history back as far as
chosen (and, for the same range, the record of calls to the person's AI models, which the history service tells), the cookies and storage of ordinary websites (the shared session, each profile session a website with a tunnel entry runs in, and a profile's in-memory session if this run made one), the cache, the saved zoom levels, the answers given per site together with the websites' approved devices, the standard-code grants of every site (an integration's stay), the choices of the integrations sites run for themselves (with site settings; their hosts end with the cookies and site data), the versions of a site's integrations the person turned down (with site settings and with all history), and (only when asked for
by name) the browser storage of every cache-served app that holds permissions; a step whose forget was written down to be made at a later start (it throws an error with `owed` true) is listed under `owed` in the result and not under `failed`; `privacy-domain.ts` is what the
Settings page may ask: how much is kept, and to clear. `local-files-domain.ts` is what Settings may ask about local files: the recorded files, deleting one's data, and clearing what the others share. Letting out: the network privacy controls, all on the
default session's one web-request owner. `net-handlers.ts` holds the three handlers (the `DNT` header,
third-party cookie stripping, the HTTPS upgrade); Global Privacy Control is not one of them, `gpc-switch.ts` decides it
for the whole process at start, and `dns-prefetch-switch.ts` turns DNS prefetching off for it, so a page's hint resolves no name on this computer; `privacy-headers.ts`, `cookie-policy.ts` and
`https-only.ts` are their pure decisions, `site-of.ts` the registrable-domain rule they share. A failed upgrade
is followed by `https-fallback.ts` (the per-tab record), `https-fallback-runner.ts` (the tab's events) and
`https-state.ts` (this run's exemptions), and ends in the sheet `https-warning-overlay.ts`
([`../../renderer/overlay/https-warning/`](../../renderer/overlay/https-warning/)). `secure-dns.ts` maps the
Secure DNS choice to the resolver's options, `secure-dns-fallback.ts` keeps the default choice (Quad9 first, this computer's DNS when Quad9 cannot be reached) by running it in secure mode and checking that Quad9 answers (why, in [`DESIGN.md`](DESIGN.md)), `quad9-ask.ts` asks Quad9 outside the resolver, `chromium-resolver.ts` hands the broker's direct dials and `orivon.net.lookup` the answers of that resolver (`net.resolveHost`), and puts no found-domain name and none the verifier serves or is to serve to it (a claimed namespace the launch did not map would reach DNS): such a name is refused in the words and with the platform code of a name Chromium cannot resolve, and leaves one log line (at most five a minute, naming the namespace, never the name); `storage-access.ts` answers the two storage-access permissions
from the cookie choice. `resolver-hold.ts` is the hold the name relay puts on Chromium's own resolver while it runs (this computer's DNS and no Quad9 check, whatever the Secure DNS setting says, so no probe of a DNS provider leaves this computer), which `install-privacy-net.ts` (the installer `../shell/shell-installers.ts` runs at start) applies and releases.

Showing what sites keep: `cookie-list.ts` is the pure side (which cookies belong to a site, a cookie's view without
its value, the key a page names it by), `cookie-runner.ts` reads and removes them through a session's cookie jar,
`site-data-inventory.ts` finds which sites keep data in a session, and `site-data-domain.ts` is what the Settings
page may ask about it. The site-info popover uses the first two via
[`site-info-ipc.ts`](../permissions/site-info-ipc.ts).

**What it depends on.** `electron` (types: the sessions cleared; the installer and the runner use it directly);
[`../sessions/`](../sessions/) (the web-request owner and the site-asker registry, and `network-service-runner.ts`, to which `install-privacy-net.ts` registers secure DNS so a restarted network service gets it again), [`../overlays/`](../overlays/)
(`tab-slots.ts`, the overlay types), [`../../protocols/`](../../protocols/) (which names the verifier routes) and [`../dev/eth-resolver.ts`](../dev/eth-resolver.ts)
(this run's developer names); [`route/tunnel-domains-subsystem.ts`](../route/tunnel-domains-subsystem.ts) (`isFoundHost`: the upgrade skips such a name);
[`../history/`](../history/) and [`../zoom/`](../zoom/) (what is forgotten through them);
[`../../broker/grants/origin-hash.ts`](../../broker/grants/origin-hash.ts) (`local-files-domain.ts` names a file by its hash);
[`../../broker/errors.ts`](../../broker/errors.ts) and the `Resolver` type of [`../../broker/policy/connect.ts`](../../broker/policy/connect.ts) (`chromium-resolver.ts`);
[`../pages/internal-ipc.ts`](../pages/internal-ipc.ts) (the shape of a page's domain).

**What it must never import.** [`../shell/`](../shell/), except `install-privacy-net.ts`, which takes
`ShellInstaller` from it as a type, and `https-fallback-runner.ts`, which takes `WindowRegistry` as a type.

**Owner stream.** `shell`.

**Electron dependence.** `clear-data.ts` receives its sessions as arguments and is testable without Electron;
which sessions there are is decided by [`../pages/start-internal-pages.ts`](../pages/start-internal-pages.ts).
The network controls decide in plain functions and meet Electron only in `install-privacy-net.ts` (the owner's
registrations, `configureHostResolver`) and in the events `https-fallback-runner.ts` listens to.

**Why it is so** is in [`DESIGN.md`](DESIGN.md): read it only when changing a decision there.
