// Transcribed from docs/architecture/capability-api.md's "The person's own network" section.
//
// lan.ts - Reaching the devices on the person's own network
//
// Held in its own file so manifest.ts stays under the source-size limit; `UdpCapability.sendLan` (./datagram.ts) is the
// only member that points here.

/**
 * A port on the devices of the person's own network: `"*"`, one port (`"5683"`) or an inclusive range
 * (`"49152-65535"`). It names no host, because a peer or a device at home has an address nobody can write into a
 * manifest ahead of time.
 *
 * A GRANT OF ITS OWN (`CapabilityKind` `'udp.send.lan'`), asked in its own words: "talk to the devices in your home"
 * is another decision than "send data to any computer on the internet". A person may allow either one and refuse the
 * other, may take either one back while the app runs, and is asked again when an update adds it. Neither implies the
 * other: `udp.send: ["*:*"]` never reaches the person's network, and this never reaches the internet. An app whose
 * peers may be in either place declares both.
 *
 * WHAT IT REACHES: a datagram whose address is private (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) or IPv6 unique
 * local (fc00::/7), this computer's own address on such a network included. The address is judged for each datagram,
 * after a name is resolved. This grant never makes Orivon look a name up: a name is resolved only where `udp.send`
 * already allows it.
 *
 * WHAT IT NEVER REACHES, whatever the list says: loopback, link-local (169.254.0.0/16, fe80::/10), multicast,
 * broadcast, the broadcast address of a network this computer is on, an unspecified address, carrier-grade NAT
 * (100.64.0.0/10), a cloud's own services at a unique local address, and any address while the app's traffic goes
 * through a tunnel. `"*"` and a range skip the ports that run a network rather than an app: every port below 1024, the
 * ports closed to every broad grant (3389, 6667 and 6697 among them), and 5351, where a router takes orders to open
 * itself to the internet. A manifest that names one of those on its own is rejected; a single device's port is asked
 * for by writing its address in `udp.send`, as in `"192.168.1.20:161"`.
 *
 * Like every send, it needs a socket bound with `scope: 'network'`: a socket bound to this computer alone reaches no
 * other device. A refused datagram is dropped and counted (`UdpSocket.droppedOutbound`, `refusals`), never an error.
 */
export type LanPort = string
