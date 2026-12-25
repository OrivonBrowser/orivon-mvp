# Why `src/main/route/` is as it is

The map is [`README.md`](README.md).

**The bypass rules of a tunnelled session add the names the verifier answers for.** `host-resolver-rules` sends `.eth` and the shared address
suffix to the verifier on this machine, but a proxy would otherwise be asked for the name first. The default session, the requests made with no session and a website's session carry each suffix both as `*.eth` and as `*.eth.` (`routedBypassRules` in `verifier-name-guard.ts`): a bypass rule for the one does not match the other, a root-dot name is not a name the verifier serves, and
a root-dot name that goes direct is found by no resolver (`../verifier/resolver-rules.ts`), so it fails where it is asked. The verifier's own fetches (gateway blocks, the
name's Helios RPC and CCIP-Read calls) for a website in the tunnel profile go through that profile's front, with the whole browser on the tunnel or off it: main marks each of the profile session's requests to the verifier (`../verifier/partition.ts`'s `withRoute`) and hands the host the front in its start message (`../verifier/host-proxy.ts`), so the tunnel button shows such a site as `on` like any other.

**The record of which websites had storage in a profile is forgotten once that storage is.** It names sites visited, so
"Cookies and site data" drops it (`forgetClearedStorage`) after it cleared every profile session, keeping what was
spared, what a tab still shows and where the site's own setting places it. Clearing history alone keeps it: it is how a
later clear reaches what the site stored.

**A routed app with no proxy is refused, not routed direct.** The hub gives it a route whose connect fails, and a front
that answers `503`. Clearing the proxy therefore stops the app instead of exposing it.

**Of a plain-http website only the chosen tunnel is written to `routes.json`.** Forgotten, the site would be loaded
directly after a restart, against what the person asked. The entry grants nothing, so T13c's reason does not reach it;
its storage record stays in memory, and a loopback address is never written. A tab opened "through my tunnel" also drops
its connections when the address of the proxy changes or goes, as every other routed page does.
