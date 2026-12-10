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
 * installed integration declares or the browser lists itself. Declaring a gateway grants nothing: the install question lists it as
 * "Opens links to <host> as <namespace> names", and it is in force only while the resolver's row for the namespace is on and that grant is
 * on. An update that names a host the person did not accept asks again.
 *
 * In force, a web address under `host` opens as the name it stands for, a tab's own address and what a page loads from it (a frame
 * excepted), whenever the browser can load the name now and the person's setting to open gateway addresses as names is on. A link copied
 * from a name of the namespace is written with the first gateway in force, and a namespace with none has no such link.
 *
 * A protocol integration lists them too (`ProtocolIntegration.gateways`), with `namespace` the `<scheme>:` of one of its schemes, and the same
 * host rules. The difference is that they are for links alone: a link copied from an address of that scheme is written with the first, and no
 * address under the host is opened as a name or as anything else in Orivon. The install asks nothing about them, since they open nothing.
 */
export interface NameGateway {
  readonly host: string
  readonly namespace: string
}
