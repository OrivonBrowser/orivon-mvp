# ADR-0231: A site may look at how a folder it keeps runs and read what it showed

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-16
- **Type:** architecture / security
- **Decided by:** owner (the browser answers it, as a capability of `IPFS_0_2`, and not a check inside the agent); AI
  recommendation for the shape and the bounds below, which are *provisional*
- **Builds on:** [ADR-0207](ADR-0207-the-agents-sites-are-built-in-webassembly-and-previewed-from-an-unannounced-copy.md)
  (the preview: a sealed session, a policy with no network, files from the caller's own space),
  [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (minor versions add functions and groups)

> Superseded by [ADR-0268](ADR-0268-a-site-opens-a-folder-it-keeps-at-an-address-the-ipfs-integration-answers.md): the `inspect` group is retired, since no integration can run a page nobody sees, read its console or take its picture, and the agent no longer checks a site it built by running it. The preview is the IPFS integration's, an address of a copy the site opens, and no tab the browser draws.

## Decision

`IPFS_0_2` gains a group, `inspect`, with two functions, `previewInspect(cid, options?)` and
`previewInspectFolder(car, options?)`. The browser runs a folder the caller keeps, or one it hands in, in a view that is
never shown and answers what it came to: whether the page loaded, its title, the errors it
reported, the warnings and errors of its console, the files and requests that failed, the text it shows, and a picture of
it. A caller that built a site can read how the site runs, not only that it built.

1. **A group of its own, `inspect`, at risk 2 and answered by the browser alone.** The words are "Look at how a site it
   keeps or builds on this computer runs: what it shows and the errors it reports". `preview` stays a function that shows a tab to
   the person and returns nothing to the caller. `inspect` returns content to the caller: what the page wrote, what its
   scripts reported and how it looked. A site the person allowed to show a preview is not thereby allowed to read one,
   so the person allows them apart, and no installed integration is ever asked for the group (`coreAnswered`, as
   `preview` is).
2. **Only a folder the caller keeps, and nothing more than a preview has.** The folder is checked as `previewOpen`
   checks it, in the caller's own pins, and a folder the caller does not keep is `invalid` in the same words, so no
   caller can probe another's space. The page runs in a fresh sealed session of the preview kind: in memory, no cache,
   every permission refused, every request that leaves the folder cancelled, a policy with `connect-src 'none'`, a proxy
   that leads nowhere, the files read from the caller's own space. The view is drawn off screen into memory and attached
   to no window, so it cannot be seen or heard, and no dialog is raised for a page nobody watches. The session is emptied
   and the view destroyed in every ending, the deadline included; a session that could not be emptied is not used again.
   No sheet asks the person: the effect is local, and what comes back is the rendering of what the caller itself stored.
   **A folder may also be handed in, and is then never kept.** `previewInspectFolder` takes the folder as a CAR of at
   most 960 KiB (what one chunk of an import holds) in place of the content id, with the same options and the same
   answer. The browser reads the CAR in memory and checks it block by block before any view is made: one root that is a
   UnixFS folder or file, every block hashing to its content id, every link under the root present, no block left over,
   at most 4096 blocks. It then serves the folder from those blocks, at the address its root has when published, in the
   same sealed session, the same slots (one for a caller and two on the computer, shared with `previewInspect`) and
   the same view. Nothing is kept, pinned or written, nothing touches the node or the caller's space, and the blocks are
   dropped when the inspection ends. No keeps check applies, because the caller can run only bytes it supplied itself;
   a CAR that fails a check is `invalid`. The reason is cost to the person: every call of the `store` group made by an
   AI agent is confirmed one by one, so keeping a folder (`importBegin`, `importChunk` and `importEnd`) in order to
   look at it would ask the person three times at each look, and looking after every change is what the function is
   for. `inspect` only reads, so it asks nothing. `previewInspect` stays for a folder a site keeps and for one too big
   for a CAR of 960 KiB.
3. **The answer is a bounded record.** `status` is `loaded`, `failed` (the page's document was not served or did not
   load), `timeout` (it did not finish or answer in time) or `crashed`. The record holds the title, up to 20 uncaught
   errors (message, source, line), up to 30 console warnings and errors, up to 30 failed or refused loads (path and
   reason; a request the preview turned away reads that the preview has no network), the visible text (at most 16384
   characters, with a flag that says it was cut), and one picture. A line the bounds leave out is counted in `omitted`, a
   line told twice is told once. The picture is PNG when that fits and JPEG otherwise, at most 256 KiB, made smaller
   until it fits, with its width, height and whether the page was cut (a whole-page picture stops at 4096 pixels). The
   bytes bound is *provisional*: it sits well under the 1 MiB a language-model request may hold, so several pictures of
   one conversation fit. The viewport (320 to 1920 by 200 to 1440, 1280 by 800 by default), a whole-page picture, a wait
   after the load (0 to 5000 ms, 1500 by default) and the page inside the folder are options within those bounds. The
   function's deadline is 30 seconds; the inspection takes at most 24 and leaves the call the rest to answer in.
4. **No interaction in this function.** Click and type are not here. They would let a caller drive a page, with a far
   larger surface to bound (what a script may do after a click, how long a session lasts), and no use has asked for it
   yet. It is a later function if use asks.

## Context

The built-in agent builds a site and sees only the build's compile problems. A site that builds and shows a blank page, a
console full of errors or a layout that is not what was asked reads as a success. Seeing the page is what lets the agent
fix it, and a person who asks another program to build a site is helped by the same look.

## Alternatives considered

- **A check inside the agent's own sandbox** (render the page in the agent's worker and read the result). Rejected: it
  would be a second renderer with its own belts to keep as tight as the preview's, and a result no other caller can use.
  The browser already has the sealed session, the policy and the kept-folder check.
- **Keep the folder first, then inspect it by its content id, for an AI agent too.** Rejected: three confirmations per
  look defeats looking at all. Lowering the confirmation of the `store` group for an agent is a change to what an agent
  may keep, which a look at a site does not warrant.
- **Return the picture and the errors from `previewOpen`.** Rejected: it changes what a granted group returns, so a site
  allowed to show a tab would read the page, and a page shown to the person does not need to be read.
- **Run the page in a tab and read it there.** Rejected: it opens a tab the person did not ask for, takes a tab's place,
  and shows the page's content on screen to someone who did not ask to see it.
- **Read the page's text and errors from its own world.** Rejected: a page could forge both. The text is read in a world of
  its own, apart from the page's scripts, so a script that redefines what the page reads of itself does not change the
  answer. What the page writes to its console and what its scripts throw is still the page's own, and says so by being
  told as such.
- **Give inspections the preview slots.** Rejected: four tabs open would leave no inspection, and an inspection would
  take a tab's place for its seconds. Inspections have two sessions of their own after the previews', one at a time for
  one caller.

## Reasoning

A capability that returns a rendering to a caller is a read of that caller's own content through the browser's own
engine, so everything it needs is already a part of the preview: the kept-folder check, the sealed session, the policy.
Giving it a group of its own keeps the person's choice precise and keeps the router from ever offering the call to an
installed integration. A bounded record keeps what comes back small enough for a language model to read and for every
caller to hold.

## Consequences

- The standard's behaviour text grows, so a module's behaviour text may hold 6000 characters, not 4000.
- A site that is allowed `inspect` reads what a folder it kept shows when it runs: its text, its errors and a picture. It
  learns nothing of the person or of another site, and a folder it does not keep is refused.
- A page that never finishes or never answers is answered with a status and what was heard, and its renderer is
  stopped; the picture is absent when none could be made.
- No new network: the view runs under the preview's policy and its session, so the list of what reaches the network is
  unchanged.
- A site that loads its data by `fetch` at run time shows only what it has from the first load, as it does in a preview,
  and the answer says each refused request, so the caller sees why.
- Every document an inspection serves is also sandboxed (scripts, its own origin and forms; no modal dialog, popup or download):
  `window.print()` goes to the operating system's print dialog, which the view's dialog setting does not cover, so a page
  nobody sees could show one on the person's screen. A sandboxed document has the engine ignore it and every other modal
  before any code of the platform runs, on every system. A tab's preview is not sandboxed: the person may print it.
- An inspection's view asks for a user's activation before a page may speak or play with sound, because speech goes through
  the system's voice service, outside the page audio the view mutes, and an inspection never has an activation. Autoplay
  with sound fails there too, a small loss of fidelity against a page nobody hears.
- The built-in agent's first question lists each group of the codes it uses, so it gains a row for `inspect`, which starts on as
  `preview`'s does: a row that only reads starts on, and the person may turn it off there or later in the agent's entry.
- A folder handed in is at most 960 KiB, one chunk of an import: a bigger one is kept first and inspected by its
  content id. A build an AI agent makes is at most 1 MiB of output, so one call covers nearly all of them and the
  agent says in words when a folder is too big.
- The browser reads a CAR that a page built, in memory, once per call: bounded in bytes and blocks, hashed block by
  block, and dropped when the look ends, so a site that sends garbage costs one read and an `invalid`.
- The function is a new function of a released minor version of the standard, so a provider built before it lacks it and
  the browser's own answers it.

## Reversibility

- **Cost to reverse:** cheap before an app calls it, moderate after: a removed function breaks every caller.
- **What would make us revisit:** a use that needs a click, a typed value or several pages in one look (then an
  interaction function, with its own bounds); a picture that does not fit 256 KiB at a size a model can read.
