# Design notes: newtab

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

## The new tab's choices

**The newcomer pin is given once, and removing it is final.** `FeaturedStore.setNewcomerPin(appIdOrUrl)` takes an app's
id (the name label of its `.orivonstack.eth` address), that address, or any other `ipfs://` or `https://` address. The
first call on a profile puts that app first in the row, adding a tile when it is not among the shipped entries. Every
later call does nothing, whether the person kept the pin or unpinned or hid it, so a setter that runs on every start
cannot put back what the person took away. Nothing calls it yet but tests: the start that gives a new profile its
pin is a later change, and it calls the store of the services (`shell.featured`).

**The page decides the order, main keeps the choices.** The entries are bundled into the dashboard, so main never reads
them; it stores keys (an id, or an address that is not a shipped app's) and the page matches them. A key is the same
text on both sides because `appKey` normalises what a caller passes and the page's ids are the shipped slugs.

**The background copy exists only while the setting is `custom`.** The store removes the file on any change of `appearance.newTabBackground` to another
value, however it came (a choice, Reset, Reset all). Once the settings are read, `reconcile()` removes a copy a run left behind by ending between
writing it and saving the setting, unless the settings file could not be read: the setting then says nothing about what the person chose. It never
runs from the constructor, which comes before the settings are read. A `custom` setting with no usable copy behind it draws the Orivon picture, and
the Settings domain refuses to set `custom` without one. A private session is given the copy by `../launch/private-picture.ts`, asynchronously.

**Picture I/O is asynchronous and one job at a time.** A picture is up to 20 MB, so nothing reads or writes one on the main thread's time: installs and
removals queue behind each other (a removal asked for first never takes a picture installed after it), and the checked bytes are kept in memory
for the page. A picked file must be a plain file (a pipe would never answer, a pseudo-file reports no size): it is opened without
blocking and looked at through the open file, never by name first (the name can change between the look and the read), and never read past its reported size, which is capped.

**The page gets bytes, not an address.** `getBackground` on the new-tab bridge answers the kind and, for a custom picture, its bytes and
type; the page makes a `blob:` URL of them, which is why its Content-Security-Policy lists `blob:` for images. The alternatives, a path or a
second address on the shell scheme, would give a page a name to ask for; the bridge answers only the dashboard's own top frame, as every
command there does. Main tells each dashboard that asked, and has not left, when the picture changes, and the page asks again.

**The brightness is a number on a channel of its own, drawn by a layer of its own.** `getBrightness` answers the setting's value and the store tells
its own listeners when that key changes, so moving the slider never makes an open page fetch a picture of up to 20 MB again. The page draws the
picture on a fixed layer behind everything (`html::before` in `../../renderer/newtab/style.css`) and filters that layer with `brightness()`, so the
base colour, the text, the tiles and the search box stay as they are, and nothing is laid over the picture. The same filter applies to the Orivon picture and
the person's own; the Settings row is hidden while the choice is no picture, and the saved value waits for the picture's return.

**What the person arranged is one value, sent whole.** The page works on its own copy and sends all of it after each change (`arrangeFeatured`), since a move can change the dock, Home and the
places of apps that stepped aside at once, and Undo is then only the last value sent again. Main reads it piece by piece and drops what is no arrangement: the page shows no site's content, but
it lives in an ordinary tab. Two new tabs open at once follow each other, and the last change wins. The file keeps its version: a build from before the dock reads
the fields it knows, and the dock's are null or absent in one it wrote.

**An app is named by its id, never by its address**, so a featured app that moves to another name stays where the person put it, and one the build stops shipping is simply not drawn.

## The dashboard

**The page runs as its site.** An integration dashboard is the ordinary page of its site's origin, in a session of its own, with the
same preload every website gets: it has `window.orivon` and never `window.orivonNewTab`, which only Orivon's own new tab holds. What
it may do is what the person granted that origin, and the one grant it needs is the list, asked when it is chosen.

**The list is a severe grant.** What is installed tells who a person is and what they can do, so the question names that and takes a
second press. The first press grants nothing. A dashboard installed with nothing else active is still not active: an installed
dashboard starts idle, and only choosing it, after this question, makes it the dashboard.

**The list belongs to the dashboard, not to the site.** The grant is the site's, and an ordinary tab of the same site holds it as much
as the dashboard does, so the provider answers only a page that runs in the dashboard's own session, for the dashboard in use. The
grant itself ends with the dashboard: when the person goes back to Orivon's new tab, chooses another dashboard, switches it off or
removes it, the origin loses it unless one of its other dashboards is still in use. A private window starts with the dashboard in use
only when the profile still held the grant when the window was made (`../launch/private-integrations.ts` leaves it out otherwise),
and gives it that grant in memory. A private window opened from a private window starts with Orivon's new tab, because nothing of the
first one's grants is on disk.

**A page that does not load is not a broken tab.** The tab shows Orivon's new tab with the reason and two buttons, Try again and
Change. A 404 from the session is a page, not a failed load, so the tab also watches the status of the navigation.

**A widget is a row of the dashboard type that no dashboard choice takes.** Its key is `widget:<id>` and its id `<origin>#widget:<id>`, in
a group of its own that is additive, so adding one never changes the dashboard a new tab opens. The choice page, the list a dashboard
reads and the command that makes a dashboard the one in use all leave a widget row out. It holds the widget as the site declared it
when the person added it and nothing else: no principal, no declaration and no files.

**A widget runs as its site and is locked to its page.** Its view has the session and the preload any tab of that site would get
when the tab that placed it has the same tunnel choice: a tab sent through Nym shows its widgets through Nym, and a widget is made
again in the session of a choice the tab takes after it was placed. Every popup is refused, and a navigation of the main frame that
leaves the widget's origin and path is cancelled. The view is not a tab, so no tab list, history or session restore sees it. A
question its page asks has no tab to be drawn in, so it is refused (`widget-pages.ts`), never drawn over the tab in front: the view
is made with `disableDialogs`, so `alert` and `confirm` return as dismissed with no box, `prompt` answers null and printing is refused.

**A placement is bound to the tab that made the call.** The router hands only the browser's own providers the page behind a call,
and `place`, `move` and `remove` refuse a call whose page has left the origin that holds the grant. The host ends a tab's placements
when the tab's main frame commits a new document, when the tab is destroyed, and when no window holds it.

**Orivon's own new tab places widgets through the same host, as the tab that asked.** It is no integration and holds no grant, so it
asks over its own channel ([`newtab-ipc.ts`](newtab-ipc.ts), which checks the sender is the new tab's own top frame on every
call) and `newtab-widgets.ts` answers with the same checks `WIDGETS_0_1` makes: a widget the list shows, a rectangle that is one, room for
what the widget needs. The owner of a placement is the web contents the call came from and never a value the page sends. The page can
move a widget past the one beside it in the list and remove one, and cannot name any other row of the registry. The list is cut at
eight, the most a page may place; a private window lists only what the person let in and changes nothing. A widget is moved past a
neighbour the page shows, not past a row that is off, so one press always changes what the person sees.

**A widget is shown whole or enough of it.** A page may place a widget partly outside its area, which cuts the view to the part inside.
The cut is shown only while it keeps at least the width and height the widget declared, in the page's own pixels, and at least 48
window pixels whatever the page asked for: below that the view is taken out of the window until the page moves it
back, so a page cannot leave a few pixels of another site's page under the pointer.

**The view goes directly over its tab.** The question panel, the sheets and the popovers are put at the top of the window's children
each time they open, so a widget placed just above its tab stays below them. The host puts the views back whenever the tab list, the
window size or the registry changes, and every half second for what no event announces; a stale position is one report late, never
wrong for long.
