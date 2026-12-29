// What a package is called, who may hold the name, and when the name is shown as verified. A package is the one origin
// that offers a manifest; its name is the manifest's `id` written as Android writes a package name. These are pure
// decisions: the install flow reads the holder from the registry and wires them.

import { PACKAGE_LIMITS } from '../contracts/index.js'
import { parseIpv6 } from '../broker/policy/address-parse.js'
import { originFromUrl } from '../broker/policy/origin.js'

/** A label of a package name: letters and digits, with hyphens only between them. */
export const PACKAGE_LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

/** Names that start with this belong to the browser's own packages; no installed manifest may take one unless the build's own list pairs the name with its origin (`PairedNames`). */
export const RESERVED_PACKAGE_PREFIX = 'orivon.'

/**
 * Whether the build's own list pairs a package name under `RESERVED_PACKAGE_PREFIX` with `origin`: the one origin the build carries that package's files for, and the only one a
 * manifest of that name is read from. A name the list does not pair with the origin asked about is never given, whoever serves the manifest.
 */
export type PairedNames = (name: string, origin: string) => boolean

/** Whether `name` is written as a package name is: reverse-DNS, `PACKAGE_LIMITS.nameMinLabels` to `nameMaxLabels` labels, lower case only. */
export function isPackageName (name: string): boolean {
  if (name.length > PACKAGE_LIMITS.nameLength) return false
  const labels = name.split('.')
  return labels.length >= PACKAGE_LIMITS.nameMinLabels && labels.length <= PACKAGE_LIMITS.nameMaxLabels && labels.every((label) => PACKAGE_LABEL.test(label))
}

export function isReservedPackageName (name: string): boolean {
  return name.startsWith(RESERVED_PACKAGE_PREFIX)
}

/** `origin` with its host reversed, or undefined when the origin has none: `https://app.uniswap.org` is `org.uniswap.app`. */
export function reversedHost (origin: string): string | undefined {
  const canonical = originFromUrl(origin)
  if (canonical === null) return undefined
  const url = new URL(canonical)
  const name = labelsOf(url).join('.')
  return isPackageName(name) && !isReservedPackageName(name) ? name : undefined
}

/**
 * The labels of the name an origin derives. A website's reversed host never starts with a number, because a host never
 * ends in one (the URL parser reads such a host as an address), so a name that starts with a port is one no website, and no
 * manifest `id` (`packageNameOf`), can take. A port that is not the scheme's own is in front, so another port of one host
 * is another package. A host with no domain structure is shared by every program of its machine or network, so it is named
 * by its port, the scheme's included.
 *
 * An IPv6 address is one decimal label, the value of its 16 bytes (at most 39 digits). That spelling is free of every other
 * name: a one-label hostname of digits is read by the URL parser as an IPv4 address (or is no host at all past 2^32), so no
 * hostname spells `<port>.<digits>`; an IPv4 name is the port and four numeric labels, so its label count differs; and a
 * domain's name starts with its top-level domain, which is never all digits. Hex groups would not be free: `1.0.0.0.0.0.0.fe80`
 * is a domain host whose name, with a port, would read as the address `fe80::1`.
 */
function labelsOf (url: URL): string[] {
  const host = url.hostname
  const port = url.port === '' ? (url.protocol === 'https:' ? '443' : '80') : url.port
  if (host.startsWith('[')) {
    const bytes = parseIpv6(host.slice(1, -1))
    return bytes === null ? [] : [port, bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n).toString()]
  }
  const labels = host.split('.')
  if (/^[0-9]+$/.test(labels[labels.length - 1] ?? '') || labels.length === 1) return [port, ...labels.reverse()]
  return url.port === '' ? labels.reverse() : [url.port, ...labels.reverse()]
}

/** Whether a manifest `id` may name its origin's package: a package name that is not the browser's (unless `paired` pairs it with the origin) and not one only an address or a port derives. */
function isClaimableName (id: string, origin: string, paired: PairedNames | undefined): boolean {
  if (!isPackageName(id) || /^[0-9]+\./.test(id)) return false
  if (!isReservedPackageName(id)) return true
  const canonical = originFromUrl(origin)
  return canonical !== null && paired?.(id, canonical) === true
}

/**
 * The name of the package an origin offers: the manifest's `id` when it is a name the origin may take, else the origin's
 * reversed host. Undefined only when neither gives a name (a host with a label no name can hold, or one with more labels
 * than a name may have), and then the origin offers no package. A name under the reserved prefix is the origin's only where `paired` says so.
 */
export function packageNameOf (manifestId: string | undefined, origin: string, paired?: PairedNames): string | undefined {
  return manifestId !== undefined && isClaimableName(manifestId, origin, paired) ? manifestId : reversedHost(origin)
}

/**
 * Whether the name is the origin's reversed host or sits under it, so the origin that offers the package is the one the
 * name says, or the build's own list pairs the name with the origin. Only an https origin is verified: another could be
 * answered by anyone on the road, and a name an address or a port derives (`reversedHost`) is the origin's own, never a claim on a domain.
 */
export function isVerifiedName (name: string, origin: string, paired?: PairedNames): boolean {
  const canonical = originFromUrl(origin)
  if (canonical?.startsWith('https://') === true && isPackageName(name) && isReservedPackageName(name)) return paired?.(name, canonical) === true
  const own = reversedHost(origin)
  if (own === undefined || !isPackageName(name) || !originFromUrl(origin)?.startsWith('https://')) return false
  return name === own || name.startsWith(`${own}.`)
}

/**
 * Whether `origin` may install a package of this name, or update it: nobody holds the name, or `holder` is that very
 * origin. The first origin to install a name keeps it on this browser. An origin that cannot be read, either side, holds nothing.
 */
export function holdsName (holder: string | undefined, origin: string): boolean {
  const asker = originFromUrl(origin)
  if (asker === null) return false
  if (holder === undefined) return true
  return originFromUrl(holder) === asker
}
