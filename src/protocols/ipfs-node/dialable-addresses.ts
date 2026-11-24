// Which of the addresses a node says it can be dialled at may be told to a page: the ones a computer on the public internet can reach, and the relay addresses
// that carry a connection to it. An address on this computer's own network says where it is and is of use to no one outside it, so it is never told.

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^(22[4-9]|2[3-5]\d)\./, /^198\.1[89]\./, /^192\.0\.0\./]
const PRIVATE_V6 = [/^::1?$/, /^f[cd][0-9a-f]{2}:/, /^fe[89ab][0-9a-f]:/, /^ff[0-9a-f]{2}:/]
/** Names under these are this network's own or no one's (RFC 6761, 6762, 8375 and the ones networks use for themselves); a name with no dot is a name on this network. */
const OWN_SUFFIXES = ['localhost', 'local', 'lan', 'home', 'home.arpa', 'internal', 'intranet', 'corp', 'private', 'localdomain', 'invalid', 'test', 'example', 'onion', 'alt']

const publicV4 = (host: string): boolean => !PRIVATE_V4.some((pattern) => pattern.test(host))

/** The IPv4 address an IPv4-mapped IPv6 address (`::ffff:a.b.c.d` or `::ffff:aabb:ccdd`) carries, else undefined. */
function mappedV4 (host: string): string | undefined {
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(host)
  if (dotted !== null) return dotted[1]
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
  if (hex === null) return undefined
  const high = parseInt(hex[1] ?? '', 16)
  const low = parseInt(hex[2] ?? '', 16)
  return `${String(high >> 8)}.${String(high & 255)}.${String(low >> 8)}.${String(low & 255)}`
}

function publicName (name: string): boolean {
  const labels = name.split('.')
  if (labels.length < 2 || labels.some((label) => label === '')) return false
  return !OWN_SUFFIXES.some((suffix) => name === suffix || name.endsWith(`.${suffix}`))
}

/** Whether `address` is a multiaddress that ends in `/p2p/<peer>` and starts at a host the public internet reaches. */
export function dialable (address: string, peer: string, maxLength: number): boolean {
  if (address.length > maxLength || !/^(\/[A-Za-z0-9._:~%-]+)+$/.test(address) || !address.endsWith(`/p2p/${peer}`)) return false
  const [, kind, host = ''] = address.split('/')
  if (kind === 'ip4') return publicV4(host)
  if (kind === 'ip6') {
    const lower = host.toLowerCase()
    const mapped = mappedV4(lower)
    return mapped === undefined ? !PRIVATE_V6.some((pattern) => pattern.test(lower)) : publicV4(mapped)
  }
  return (kind === 'dns' || kind === 'dns4' || kind === 'dns6') && publicName(host.toLowerCase())
}

/** At most `most` of `addresses`, each at most `maxLength` characters, that a peer outside this network can dial, none twice. */
export function publicAddresses (addresses: readonly unknown[], peer: string, most: number, maxLength: number): string[] {
  return [...new Set(addresses.filter((address): address is string => typeof address === 'string' && dialable(address, peer, maxLength)))].slice(0, most)
}
