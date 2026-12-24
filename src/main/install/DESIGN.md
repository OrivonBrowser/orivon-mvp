# `src/main/install/`: design

**A local page's manifest is read again at every load, and only what it adds is asked about.** `grant-without-install.ts` serves pages on a loopback
origin: its grants last the session and its manifest comes from the sender frame's own origin, past the HTTP cache, since the developer edits it
while the browser runs. What was granted stays. What the manifest asks beyond it, a new permission or more of a held one, is asked about at that load.
A no keeps the earlier grant and holds until that permission is declared differently (`LocalAnswers`). A page allowed more loads again, since its policy
was made from the grants of its load.

A limit no pattern shows (curves, quota, socket count) keeps its earlier value in the registered manifest until the yes, because the broker reads it
from there. It is one limit for every permission that uses it, so it rises only when each one held is allowed more in the same answer; a held
permission the manifest no longer names cannot be, and keeps it.
