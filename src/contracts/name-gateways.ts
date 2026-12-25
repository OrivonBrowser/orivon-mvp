// Transcribed from docs/architecture/integrations.md, section "Name gateways".
//
// name-gateways.ts - The web hosts a name resolver says serve its names, and a protocol integration its addresses
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `NameResolutionIntegration.gateways` there lists these, and so does
// `ProtocolIntegration.gateways` in integration-protocols.ts.

/**
 * A host that serves the names of one of a name resolver's namespaces as web addresses: `{ host: 'eth.limo', namespace: '.eth' }` serves
 * `vitalik.eth` at `vitalik.eth.limo`, so an address `<labels>.<host>` stands for the name `<labels><namespace>`.
 *
 * A resolver lists at most 4, in the order a link to a name should prefer them. The manifest is read as follows:
 * - `host` is lower-case ASCII of two labels or more, with no scheme, port or path, and each host is listed once.
 * - `namespace` is one of the resolver's own `namespaces`, never `*`.
 *
 * The browser refuses the install when a host is a public suffix, ICANN's or a private one, or is equal to, under or over a host another
 * installed name resolver declares or the browser lists itself. Declaring a gateway grants nothing: the install question says, in a High
 * row, that links to the host open as names and that what websites load from it is replaced, and it is in force only while the resolver's row for the namespace is on and that grant is
 * on. An update that names a host the person did not accept asks again.
 *
 * In force, a web address under `host` opens as the name it stands for, a tab's own address and what a page loads from it (a frame
 * excepted), whenever the browser can load the name now and the person's setting to open gateway addresses as names is on. A link copied
 * from a name of the namespace is written with the first gateway in force, and a namespace with none has no such link.
 *
 * A protocol integration lists them too (`ProtocolIntegration.gateways`), as a different thing that shares this shape. Its `namespace` is the
 * `<scheme>:` of one of its schemes, and `{ host: 'gateway.example', namespace: 'web3:' }` stands for the link `https://<label>.gateway.example/<path>`
 * of `web3://<label>/<path>`, where the name is one lower-case DNS label of at most 63 characters: the address under the host is never read back. They are
 * for links alone and only while that integration is in use for the scheme; no address under the host is opened as a name or as anything else in
 * Orivon, the browser never fetches from it, and the install asks nothing, since they open and claim nothing (two protocol integrations may list the same
 * host). Their host is refused when it is equal to, under or over a host a name resolver or the browser lists, or under a top-level domain a name resolver
 * serves (a copied link would open a different name in Orivon than the content copied), or when it is not a name by the one name rule of
 * `src/standards/dns-name.ts`, which reserves `.orivon`, `.localhost`, `.local`, `.internal` and the other top-level domains kept for special use (a
 * shared link would point its recipient at their own computer or network); any other host is the integration's to choose.
 */
export interface NameGateway {
  readonly host: string
  readonly namespace: string
}
