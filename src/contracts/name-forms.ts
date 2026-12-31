// Transcribed from docs/architecture/integrations.md, section "Names that are not hosts".
//
// name-forms.ts - How people write the names of a name system whose names are not hosts, such as `alice@place`
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `NameResolutionIntegration.writtenAs` there lists these.

/** Where the sign of a `NameForm` stands: `@place`, `alice@place` or `place@`. */
export type NameSignPlace = 'before' | 'between' | 'after'

/**
 * A way of writing the names of one of a resolver's namespaces with a sign of their own instead of dots. A page is known by a host, so each written
 * name stands for one host under the namespace and each such host for one name. With the sign `@` and the namespace `.example`:
 *
 * | Written | Host |
 * |---|---|
 * | `@place` (`before`), `place@` (`after`) | `place.example` |
 * | `alice@place` (`between`) | `alice--place.example` |
 * | `sub.alice@place` (`between`) | `sub.alice--place.example` |
 *
 * The two labels at the sign share one label of the host, so that two names never share cookies or storage. A label is what a host label is, lower-case,
 * with no two hyphens in a row but those of `xn--`; what follows a sign, or comes before one written after, is one label. A name whose host would hold a
 * label over 63 characters has none and is not offered.
 *
 * The manifest is read as follows:
 * - `namespace` is one of the resolver's own `namespaces`, listed by one form at most, never `*` and never a top-level domain ICANN delegates.
 * - `sign` is 1 to 4 characters, each one of `! $ & * + < = > @ ^ ~`, a currency sign or an emoji. Any other is refused, `#` and `:` among them, since it may be taken for a part
 *   of an address or of a word.
 * - `places` lists one place or two, each once, and never both `before` and `after`, whose names would stand for the same host.
 *
 * What the browser does with it:
 * - Typing such a name searches, as any text that is no address does. The suggestions under the address bar offer to open it with this resolver, beside
 *   every other resolver whose form the text fits. Nothing is asked of the resolver before the person chooses it.
 * - `resolve` is given the host, never the written name.
 * - The page opens at `http://<host>/`, and at `https://<host>/` when the name holds content instead of an address. A server is asked over plain HTTP
 *   on port 80, with the written name in `Host` when it is ASCII, and never over https. The browser marks such a page 'Not secure'.
 * - The name is shown as it is written. Where two resolvers use one sign, only the names of the first in the registry are; the others' show their host.
 *
 * A form grants nothing. An update that adds one, or changes one, asks the person again.
 */
export interface NameForm {
  readonly namespace: string
  readonly sign: string
  readonly places: readonly NameSignPlace[]
}
