# ADR-TBD: An extension asks for standard codes through its `orivon` key and uses them as its own principal

- **Status:** proposed; amends [ADR-0045](ADR-0045-window-orivon-refuses-extension-code-a-filter-not-a-sandbox.md), which refused an extension every `window.orivon` call, by giving an extension's own pages `orivon.use` and nothing else
- **Date:** 2026-10-29
- **Type:** security
- **Decided by:** AI recommendation, provisional until the owner confirms that [ADR-0097](ADR-0097-an-extension-the-person-allows-in-private-windows-runs-there-as-a-copy.md) is the private-window model an extension follows (the last point of Reasoning)

## Decision

An extension lists the standard codes it wants in the `orivon` key of its manifest, `{ "codes": ["ETH_NET_0_1_READONLY"] }`: a
list of at most 16 official codes, each of the shape the standards use, and nothing else under the key. The install question
says, in the words of each code's groups, what the extension will use, and agreeing to the question grants those groups to
the extension and remembers them, marked as asked at install. An extension that puts anything else under `orivon` is
refused at install. An update that widens the list asks again, and removing the extension removes what it held.

The extension is a principal of its own, `chrome-extension://<id>`, beside a site, an integration and the browser's own
callers. Its pages and its popup get `window.orivon` with `use` and nothing else; a code the extension holds answers with its
handle, and a code it does not hold resolves `null`. No question is ever drawn on an extension's page: what the extension may
use is what its install question showed. A service worker and a sandboxed page of the extension have no `window.orivon`.
A content script is refused as before: in the main world of a website its `orivon.use` is refused by the caller filter of
ADR-0045, and in its isolated world there is no `window.orivon` to call.

## Context

Extensions that read a blockchain or a name for the person (a wallet, a content blocker with a reputation list) need the
same standards a Web3site uses, and had no way to ask: ADR-0045 refuses any call that comes from extension code, which is
right for a script an extension runs on a website's page and wrong for the extension's own page. Two questions were left open
by the plan for extensions: who the caller is when an extension's page calls, and how the extension says what it
needs.

## Alternatives considered

- **Treat the extension's page as the website it is shown on, or as the browser itself.** Rejected: it lets an extension
  inherit what a site was granted, or hold what only the browser's own pages hold. Neither is a decision the person made.
- **Ask on the extension's page when it first calls, as a site is asked.** Rejected: an extension's page can be a popup the
  person never sees until it opens, and a question there is easily mistaken for the website's. Install is where the person
  already decides about an extension, and it names the codes there.
- **Let a content script borrow the extension's grants** (it is the same extension). Rejected: a content script runs among
  a website's scripts, and a handle it could use would be reachable by that page through the content script's own
  messages. The extension's page is the one place its code runs alone.
- **A new manifest key for each permission** (`orivon.net`, `orivon.fs`). Rejected: `orivon.codes` is the standards' own
  vocabulary, and a key for something else can be added when something else exists.

## Reasoning

The broker already derives the caller from the sending frame and never from a message (T3). Doing the same for an extension
costs one function (`extensionPrincipalOf`, `src/broker/policy/origin.ts`) and one rule in the transport: only `use.*` may be
made as an extension. The function requires the frame to be the top frame of its window, the address to be exactly
`chrome-extension://` and 32 letters from a to p, Chromium's own origin for the frame to be the same string, and the
extension to be loaded in the session at that moment. A frame that fails any of these is not an extension's, and its call is
refused for want of an authenticated origin.

Grants are the existing ledger's, keyed by principal and code and group, with `chrome-extension://<id>` as one more
principal kind. Granting at install means the question that already exists carries the decision, the extension holds
nothing before the person agrees, and removing the extension is one deletion.

`window.orivon` on an extension page is installed by a function serialised into the main world, as the website's is, but
with no caller attribution: every script on an extension's own page is the extension's, and the broker, not the page,
decides who is calling. The website's filter is unchanged, so a content script in the main world of a website is still
refused. A residual risk remains and is recorded in the security model: a website can navigate a tab to a page the
extension lists as web-accessible, and that page runs as the extension, as in Chrome.

**Private windows.** ADR-0097's switch, "Run in private windows", off until the person turns it on, is the model an
extension follows, and an extension is no exception to it: an extension that is allowed there runs in a private window as a
copy, and its code grants are among the copied choices. The copy is read from the profile when the private session starts, a
later change is held in memory, and nothing is written back. An extension not allowed there is not loaded and holds nothing
in a private window. Installing an extension stays refused in a private window. The same switch is the model for an
integration the person installed from a website, so the rule for extensions and for integrations is one rule. This is the
point the owner has not yet confirmed, and the decision stays *provisional* until the owner does: if an extension should
instead run in a private window without the switch, or with a different default, this decision is revisited at that point
and the copy of the grants follows whatever the copy of the extension does.

## Consequences

- An extension can read the chain for the person without a question on its page, and cannot ask for more than it listed
  when it was installed or updated.
- A manifest's `orivon` key now accepts `codes`; every other member under it is refused, as it was.
- A website's page cannot cause an extension to be asked anything, and an extension's script on a website still has no way
  to use a handle.
- A tab that a website navigates to a web-accessible page of an extension runs that page as the extension. An extension
  author should not list a page that acts on what it is sent as web-accessible.
- The extension principal and its stored rows are one more kind for the grants storage and for the private copy to carry.

## Reversibility

- **Cost to reverse:** moderate. The manifest key is read by extensions in the wild once shipped; the principal and the
  storage are internal.
- **What would make us revisit:** a decision that extensions in private windows follow another rule than the switch, or a
  report of a way a page that is not the extension's gets `chrome-extension://<id>` as its caller.
