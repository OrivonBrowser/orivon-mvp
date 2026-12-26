// What the programs and files that name a computer's DNS domain and its DHCP options print, for the tests of the search for a proxy script.
// Not *.test.ts, so vitest does not collect it as a suite.

/**
 * A `DhcpInterfaceOptions` value as `reg query` printed it on a Windows computer: twelve options the client asked for and the server did
 * not answer (length 0, option 252 the first of them), then the subnet mask, the lease time, the server and the message type. Published with
 * a forensic parser of the value, which reads these 336 bytes to their end as records of five words and the data padded to a word.
 */
export const BLOB_WITHOUT_252 = [
  'FC00000000000000000000000000000059440D00',
  '7900000000000000000000000000000059440D00',
  '7700000000000000000000000000000059440D00',
  '2F00000000000000000000000000000059440D00',
  '2E00000000000000000000000000000059440D00',
  '2C00000000000000000000000000000059440D00',
  '2B00000000000000000000000000000059440D00',
  '2100000000000000000000000000000059440D00',
  '1F00000000000000000000000000000059440D00',
  '0F00000000000000000000000000000059440D00',
  '0600000000000000000000000000000059440D00',
  '0300000000000000000000000000000059440D00',
  '01000000000000000400000000000000D5401408FFFFFF00',
  '33000000000000000400000000000000D540140800000708',
  '36000000000000000400000000000000D5401408C0A850FE',
  '35000000000000000100000000000000D540140805000000'
].join('')

const word = (value: number): Buffer => {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value)
  return bytes
}

export interface DhcpRecord {
  readonly option: number
  /** The data as the server gave it, before the padding; text is written as Latin-1. */
  readonly data?: Buffer | string
  /** The vendor-specific flag. */
  readonly vendor?: number
}

/** The value in the layout the client keeps: per record the option, one unknown word, the length, the vendor flag and one unknown word, then the data padded to a word with zeros. */
export function dhcpBlob (records: readonly DhcpRecord[]): Buffer {
  return Buffer.concat(records.flatMap((record) => {
    const data = typeof record.data === 'string' ? Buffer.from(record.data, 'latin1') : record.data ?? Buffer.alloc(0)
    return [word(record.option), word(0), word(data.length), word(record.vendor ?? 0), word(0x081440d5), data, Buffer.alloc((4 - data.length % 4) % 4)]
  }))
}

const INTERFACES = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces'
const PARAMETERS = 'HKEY_LOCAL_MACHINE\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters'

/** `reg query <Interfaces> /s /v DhcpInterfaceOptions`: CRLF, a blank line, each key holding the value, and the count of matches at the end. */
export function interfaceOptions (blobs: ReadonlyArray<{ readonly guid: string, readonly hex: string }>): string {
  const lines = blobs.flatMap(({ guid, hex }) => ['', `${INTERFACES}\\{${guid}}`, `    DhcpInterfaceOptions    REG_BINARY    ${hex}`])
  return `${lines.join('\r\n')}\r\n\r\nEnd of search: ${String(blobs.length)} match(es) found.\r\n`
}

/** `reg query <Interfaces> /s /v DhcpIPAddress`, each key as `interfaceOptions` prints it. */
export function interfaceLeases (leases: ReadonlyArray<{ readonly guid: string, readonly address: string }>): string {
  const lines = leases.flatMap(({ guid, address }) => ['', `${INTERFACES}\\{${guid}}`, `    DhcpIPAddress    REG_SZ    ${address}`])
  return `${lines.join('\r\n')}\r\n\r\nEnd of search: ${String(leases.length)} match(es) found.\r\n`
}

/** `reg query <Parameters> /v <name>`: the value `data` of type REG_SZ, as one `name`d value. */
export function parametersValue (name: string, data: string): string {
  return `\r\n${PARAMETERS}\r\n    ${name}    REG_SZ    ${data}\r\n\r\n`
}

/**
 * `scutil --dns` on a Mac joined to a network with a DNS domain: the default resolver with its search domain, the multicast resolvers every Mac
 * carries (`local` and the link-local reverse zones), and the same default resolver again for scoped queries.
 */
export const SCUTIL_DNS_JOINED = `DNS configuration

resolver #1
  search domain[0] : corp.example.com
  nameserver[0] : 10.1.1.1
  nameserver[1] : 10.1.1.2
  if_index : 14 (en0)
  flags    : Request A records
  reach    : 0x00020002 (Reachable,Directly Reachable Address)

resolver #2
  domain   : local
  options  : mdns
  timeout  : 5
  flags    : Request A records
  reach    : 0x00000000 (Not Reachable)
  order    : 300000

resolver #3
  domain   : 254.169.in-addr.arpa
  options  : mdns
  timeout  : 5
  flags    : Request A records
  reach    : 0x00000000 (Not Reachable)
  order    : 300200

resolver #4
  domain   : 8.e.f.ip6.arpa
  options  : mdns
  timeout  : 5
  flags    : Request A records
  reach    : 0x00000000 (Not Reachable)
  order    : 300400

DNS configuration (for scoped queries)

resolver #1
  search domain[0] : corp.example.com
  nameserver[0] : 10.1.1.1
  nameserver[1] : 10.1.1.2
  if_index : 14 (en0)
  flags    : Scoped, Request A records
  reach    : 0x00020002 (Reachable,Directly Reachable Address)
`

/** A Mac with two search domains and a VPN's resolver that answers one domain only. */
export const SCUTIL_DNS_VPN = `DNS configuration

resolver #1
  search domain[0] : lan
  search domain[1] : home.example.net
  nameserver[0] : 192.168.1.1
  if_index : 14 (en0)
  flags    : Request A records
  reach    : 0x00020002 (Reachable,Directly Reachable Address)

resolver #2
  domain   : vpn.corp.example.com
  nameserver[0] : 10.8.0.1
  if_index : 21 (utun4)
  flags    : Request A records
  reach    : 0x00000003 (Reachable,Transient Connection)
  order    : 100000

resolver #3
  domain   : local
  options  : mdns
  timeout  : 5
  flags    : Request A records
  reach    : 0x00000000 (Not Reachable)
  order    : 300000

DNS configuration (for scoped queries)

resolver #1
  search domain[0] : lan
  nameserver[0] : 192.168.1.1
  if_index : 14 (en0)
  flags    : Scoped, Request A records
  reach    : 0x00020002 (Reachable,Directly Reachable Address)
`

/** A Mac whose network has no DNS domain: a resolver with name servers and no search domain. */
export const SCUTIL_DNS_BARE = `DNS configuration

resolver #1
  nameserver[0] : 168.63.129.16
  if_index : 12 (en0)
  flags    : Request A records
  reach    : 0x00020002 (Reachable,Directly Reachable Address)

resolver #2
  domain   : local
  options  : mdns
  timeout  : 5
  flags    : Request A records
  reach    : 0x00000000 (Not Reachable)
  order    : 300000

DNS configuration (for scoped queries)

resolver #1
  nameserver[0] : 168.63.129.16
  if_index : 12 (en0)
  flags    : Scoped, Request A records
  reach    : 0x00020002 (Reachable,Directly Reachable Address)
`

/** The file systemd-resolved keeps at /etc/resolv.conf: its own stub as the one name server and every search domain it has. */
export const RESOLV_CONF_STUB = `# This is /run/systemd/resolve/stub-resolv.conf managed by man:systemd-resolved(8).
# Do not edit.
#
# This file might be symlinked as /etc/resolv.conf. If you're looking at
# /etc/resolv.conf and seeing this text, you have followed the symlink.

nameserver 127.0.0.53
options edns0 trust-ad
search corp.example.com
`
