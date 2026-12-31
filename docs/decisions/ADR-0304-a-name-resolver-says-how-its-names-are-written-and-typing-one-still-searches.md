# ADR-0304: A name resolver says how its names are written, and typing one still searches

- **Status:** accepted
- **Date:** 2026-12-31
- **Type:** architecture
- **Decided by:** owner (names that are not made of dots, with any sign, brought by an integration or by the person; typing one searches, and the suggestions offer it; core gives the support and brings no such name system), AI recommendation accepted by default (the mapping to a host, plain HTTP, how it is shown)

## Decision

A name resolver may list `writtenAs`: for one of its namespaces, a sign and where it stands, so that `alice@bitcoin` is a name of it. The browser maps each
such name to one host under the namespace (`alice--bitcoin.example`) and back, and holds no sign of its own. Typing a name of this kind searches, as any text that is no
address does; the suggestions under the address bar offer to open it with each resolver whose form it fits. A person may add ways of writing addresses of their own in
Settings, which are offered in the same list and open the address the person gave.

## Context

The Spaces Protocol names people and sites `alice@bitcoin` on Bitcoin. Orivon reads a name only when it is a host: letters, digits, hyphens and dots. In a URL,
`http://alice@bitcoin/` is the user `alice` at the host `bitcoin`, so such a name cannot be a page's address as it stands.
Whoever builds an integration for such a name system needs the browser's part of it: this is that part, and the integration is theirs.

## Alternatives considered

- **`@` built into the browser.** One name system would be core's, and the next one, with `#` or `~`, would need a release.
- **Enter opens the name.** The text is an e-mail address, a handle on a social network or a search far more often than a name, two name systems may share a sign, and
  the person chose neither. A lookup would also tell the name system's servers what was typed.
- **A look-up while the person types, to offer only names that exist.** What is typed would leave the computer before Enter.
- **A pattern (a regular expression) in the declaration.** It could match every word, could not be turned back into the name shown, and could not be explained to a person.
- **`alice.bitcoin.example`, one label for each part.** Every name of a space would then be one site to the engine, and could set cookies the others read.

## Reasoning

The host is what the engine separates sites by, so the mapping must be exact in both directions; joining the two labels at the sign with two hyphens, which no other label may
hold but `xn--`, gives that and keeps each name a site of its own. Suggestions already stand between what is typed and where it goes, so a second kind of name needs no new place.

## Consequences

- A page at a server's address opens over plain HTTP: no authority signs certificates for such names. It is marked "Not secure" and is no secure context.
- A link to such a name in a page is written with its host.
- Names whose host would hold a label over 63 characters do not open.
- A name system that writes `#` cannot use it here: in an address it starts the fragment, and many readers of an address cut there.

## Reversibility

- **Cost to reverse:** moderate. The member is optional, but the host is where a site's storage lives, so changing the mapping loses it.
- **What would make us revisit:** a name system that needs a sign made of letters, or one whose servers can prove who they are.
