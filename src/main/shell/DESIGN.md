# Design notes: the shell

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A page that has committed is loaded again in the view that suits it, and the second load sends the referrer the first one did.** A tab
moves to a view of another kind (an app's view to a website's, a website's to an app's once the site is let in) at `did-navigate`,
because the page that reached the new kind is only known once Chromium has committed it. Loading it again in the new view with no
referrer made `document.referrer` read empty, and a sign-in that checks the page it came from failed. What the first load sent is not worked out
again: [`page-referrer-policy.ts`](page-referrer-policy.ts) keeps the `Referer` header of each main-frame request as it left (after the page's policy and
after every handler that may change a header), and the swap hands that to `loadURL` (`referrerAlreadySent`,
[`navigation-referrer.ts`](navigation-referrer.ts)) under the browser's default policy when the default sends it again, and as the whole address when the page asked for more.
So the second load sends exactly what the first did, never more: a page that asked for none, or for the origin only, is read as it asked. A record is taken once,
by the commit it belongs to, so a commit that sent no request (a page the cache answered) is never given an earlier load's. A request the watch did not see
(a page a service worker answered, a session the watch does not cover) has none, and the load is sent without one. The referrer of a navigation the shell stops before it
commits is worked out from the initiating page instead (`initiator-referrer.ts`), since no request exists yet.

**The new view's list ends with the committed page, loaded last.** A restored entry of the back and forward list carries no referrer, only its address and
title (its saved state would carry a form's values and body). So when the swap has a referrer to send, the pages before the committed one are restored and the committed one is loaded after
them, with it (`carryHistory`, [`tab-history.ts`](tab-history.ts)); a page with pages after it keeps the whole list and reloads its entry, as it did.

**A page's sessionStorage goes with it to a view of the same origin, read from the old page and written into the new one before its first script.** In a browser a tab
holds one session-storage namespace for its life, so a page that wrote a value, was let in as an app and was loaded again finds the value. Electron builds a view with a
namespace of its own, so the value has to be carried. A website's view that the tab leaves is parked and returns with its own storage ([`tab-parking.ts`](tab-parking.ts));
the swap that gives a site the app flag has no such view to return to, since the app flag is fixed when a view is built. The old page's top-frame preload reads it and answers over IPC
(never the page's own world, which can replace what it reads), main holds it for the new view, and the new view's preload takes it synchronously as its document starts and writes it
([`session-storage-handoff.ts`](session-storage-handoff.ts), [`../../preload/session-storage-handoff.ts`](../../preload/session-storage-handoff.ts)).
What goes is what the page holds now, and what its document began with where the page has removed it since: the preload copies the storage as the document begins (after what an earlier swap carried
in, and not when it holds more than main takes), because the new page is the same document run again, and a page that reads a key and removes it, as a sign-in confirmation does with its challenge, would find nothing the
second time (`restoreConsumed`, [`session-storage-snapshot.ts`](session-storage-snapshot.ts)). A key the page wrote is carried, a value it changed is carried as it is now, and a key it removed is back.
Only the origin the page was read from receives it, once, and only in a view built for it, which alone pays a synchronous call (`--orivon-session-storage-carry`). A new view's preload also runs in the empty document the view starts with, before its page commits, when the frame has no address yet: that run takes nothing and does not end the hold, which the page that follows takes. A report past what Chromium keeps for an
origin (10 MiB, two bytes to a character) or of a shape no page makes is dropped whole, with a log line, never cut. A swap reads before it is made, so for the moment the page is asked (a few
milliseconds; `READ_TIMEOUT_MS` is its ceiling, *provisional*) the tab still shows the old view, and the swap is not made if the tab has moved on by then. A page that does not answer in time is swapped without its storage.
What is not carried: the storage of an origin other than the one the old page shows, which no page can read, and a page's that does not answer in time. Nor is it carried across a route boundary: a session is a route, so what a site stored in one was stored by a page that reached it that way, and showing it to a page that reached the site another way would link the two. It goes only where the session stays the same (a view rebuilt for the app flag), or between the website session the origin gets under the tab's choice and the app's own partition, in either direction (`storageMayCross`, [`session-storage-snapshot.ts`](session-storage-snapshot.ts); `storageMayCrossSwap`, [`tab-partition.ts`](tab-partition.ts)). A temporary routed session, a local file's session, and a swap between websites whose tunnel state differs (a site's tunnel turned on while its page loads) carry nothing. A page that still has an opener is not asked either: it runs, with that opener, for as long as the swap waits, and a swap that cuts an opener (a popup that returns to an app) must be made before its scripts do. A tunnel choice and a woken tab swap views without asking for it.

**An address typed into the tab that the page already shows is loaded again as a reload would be.** The first-visit answer that lets a site in reaches the new view
through the address bar's own path (`repartitionForTarget`, [`load-in-tab.ts`](load-in-tab.ts)), not through a commit, so that path carries the same two things: the
page's sessionStorage, and the referrer its load was sent (`referrerOfShownDocument`, kept at each commit, only for the address the page is at). Any other typed address is a new load of the person's and is sent none; a step
through history goes to a page the view no longer holds, and carries neither.
