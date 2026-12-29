// Whether a peer's certificate chains to one of a given set of roots, each link's signature checked. The runtime adds
// every certificate a `pfx` bundle carries to what a connection trusts, so its own verdict does not say which.

import { X509Certificate } from 'node:crypto'
import * as tls from 'node:tls'
import type { DetailedPeerCertificate } from 'node:tls'

/** The roots the runtime itself trusts for a connection that names none. */
export function runtimeRoots (): readonly string[] {
  return tls.getCACertificates?.('default') ?? tls.rootCertificates
}

let parsed: { readonly of: readonly string[], readonly roots: readonly X509Certificate[] } | undefined

function rootsOf (pems: readonly string[]): readonly X509Certificate[] {
  if (parsed?.of !== pems) parsed = { of: pems, roots: pems.map((pem) => new X509Certificate(pem)) }
  return parsed.roots
}

/** Far past any real chain, so a chain that repeats itself ends. */
const MAX_CHAIN = 16

export function chainsToRoot (peer: DetailedPeerCertificate, pems: readonly string[]): boolean {
  const roots = rootsOf(pems)
  let link: DetailedPeerCertificate | undefined = peer
  for (let depth = 0; link?.raw !== undefined && depth < MAX_CHAIN; depth++) {
    const certificate = new X509Certificate(link.raw)
    if (roots.some((root) => root.fingerprint256 === certificate.fingerprint256 || (certificate.checkIssued(root) && certificate.verify(root.publicKey)))) return true
    const issuer: DetailedPeerCertificate | undefined = link.issuerCertificate
    if (issuer?.raw === undefined || !certificate.verify(new X509Certificate(issuer.raw).publicKey)) return false
    link = issuer
  }
  return false
}
