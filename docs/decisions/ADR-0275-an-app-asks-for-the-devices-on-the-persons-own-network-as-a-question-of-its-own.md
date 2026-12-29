# ADR-0275: An app asks for the devices on the person's own network as a question of its own

- **Status:** accepted
- **Date:** 2026-12-22, accepted 2026-12-24
- **Type:** security
- **Decided by:** owner

## Decision

A manifest may declare `net.udp.sendLan`, a list of ports (`"*"`, one port, or a range) and no host. It is a capability
kind of its own, `udp.send.lan`: its own row, sentence and switch in every question and in the site's permission list,
refused or taken back without touching `udp.send`. It lets an app send UDP datagrams to devices on the networks the
computer is on. `udp.send: ["*:*"]` goes on meaning public addresses and nothing else.

**It reaches** a private address (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16) and an IPv6 unique-local one (fc00::/7),
judged for each datagram on the address it is sent to. This computer's own address on such a network counts.

**It never reaches** loopback, link-local (169.254.0.0/16, where clouds keep their metadata service, and fe80::/10),
multicast, broadcast, the broadcast address of a network the computer is on, an unspecified address, carrier-grade NAT, a
private address wrapped in 6to4 or NAT64, or the two unique-local prefixes where AWS and Google answer their own machines.
It reaches nothing for an app the person sends through a tunnel, or while a system proxy applies. A literal in `udp.send`
(`"192.168.1.20:161"`) goes on reaching exactly what it names.

**Ports.** `"*"` and a range skip every port below 1024, the ports closed to broad grants (`reserved-ports.ts`) and 5351;
a manifest that names one of them alone is rejected. *Provisional*: a real app that needs one of these on devices nobody
can name ahead of time would settle it. Widening the list later breaks no app; narrowing it would.

**The sentence.** "Talk to the devices in your home: your router, printer, TV and anything else on the same network",
always as a warning.

## Context

Two peers of one app in one home, a laptop and a desktop, try each other's private address first. That path was closed to
them: `*:*` is public only, on purpose (`security-model.md` T12), and a manifest can name single private addresses, which
nobody knows when the manifest is written. Measured with two Hyperswarm apps, each beside a peer behind the same public
address: a small one did not connect in 7 runs of 7 with `udp.send: ["*:*"]` and connected in 5 of 5 with this grant; a
larger one joined in 8 tries of 10 with public addresses only and in 10 of 10 with its own address named. The library pings
the peer's private address first and, when that is refused, often gives up without trying the public one. That second path
needs a router that sends a datagram for its own public address back inside, which many do not.
Reaching a private address nobody wrote down is the first of the missing primitives in
`docs/planning/compatibility/table-3k-protocol-stacks.md`.

## Alternatives considered

**A reserved pattern inside `udp.send`** (`"lan:*"` beside `"*:*"`). It adds no kind, and an older Orivon would read it as
an ordinary host name that never answers. Rejected: a grant is one row and one switch per kind, so a person could not say
yes to the internet and no to their home, nor take the home back alone, which are the two answers this question exists for.
`ADR-0034` split listening for the same reason.

**Let `*:*` reach the local network.** Every app that holds it today would gain the person's home with no question.

**Address ranges in the pattern grammar** (`"192.168.0.0/16:*"`). An author cannot know the person's network, so everyone
would write all three ranges: the same reach, shown as numbers most people cannot read.

**Answer only a device that sent first.** Narrower, and enough when the other side is not in Orivon. Two apps in Orivon
would each wait for the other.

**Only addresses on the networks this computer is directly on.** Smaller: it leaves out a provider's or an employer's
private network behind the router. It would also leave out the second half of a home with two routers (a provider's box and
the person's own), where the direct path is as wanted as anywhere, and the sentence would not change.

**The person picks each device**, as with USB devices (`ADR-0068`). It suits a printer. It does not suit peers: their
addresses arrive from a network of strangers, several for each peer, valid for moments, and there is no name to show.

**One kind for UDP and TCP together.** A grant given today would grow the day TCP is added, without a question.

## Reasoning

The two claims differ in who is exposed. "Send data to any computer on the internet" exposes strangers who chose to be
reachable; this exposes devices in the person's home that were never meant to be. That is a decision a person can make only
if it is asked alone, in words about their home.

## Consequences

**The attack this opens.** A page the person allowed can probe their network address by address and learn which devices
answer; can command the ones that obey any datagram from their own network (some lamps, plugs and speakers do); can try a
flaw in one; and can send what it learned out through another grant. Before this, a page could aim only blind HTTP requests
at addresses it guessed (`security-model.md` T12 says why): new are the answers, and devices that speak UDP. The network is
not always the home: at work, or over a VPN, it is the employer's, a private address beyond the router is reached where the
router forwards to it, and virtual machines and containers on the computer have private addresses too. A service on this
computer that listens on every interface answers as well, even where a firewall hides it from other devices, because the
datagram never crosses the firewall.

**What bounds it.**
- Only an app with a manifest can ask, the switch starts off, and an update that adds it asks again. The row is the first
  of the question, so it is in sight over "Grant all" however many permissions follow it.
- It needs a socket bound for the network, `udp.bind.network`, which is a second warning.
- A device's settings page, and everything else over TCP, stays out of reach. So do the services that run a network
  (DNS, DHCP, TFTP, SNMP), and 5351, where one datagram makes most home routers open a port to the internet.
- No multicast and no broadcast, which are `udp.discovery`'s, a grant of its own: one datagram under this one never
  reaches every device.
- The grant is read again for each datagram, so switching it off stops the next one on a socket already open. A name is
  judged by the address it resolved to. The grant itself never makes Orivon resolve a name, so it is no way to carry data
  out through DNS.
- There is no limit on how fast an app sends, as with every other grant (`docs/open-questions.md` A82).

**What it costs.**
- An Orivon that does not know `sendLan` rejects the whole manifest, as with every field added under `net`. An app declares
  it once the versions its users have know it.
- An update's question lists everything the new version declares and is answered as a whole, as for every permission: to
  take the update and not this, the person switches it off afterwards.
- macOS 15 and later ask once more, for Orivon as a whole, before any program reaches the local network; what is refused
  there fails here as an unreachable address (not measured).
- On a site at Level 4 the row loses its warning mark, as every grant does (`ADR-0037`). The sentence stays.
- The broadcast address of a network the computer reaches through a router cannot be known here. Routers do not forward
  such datagrams by default (RFC 2644).
- Sockets are IPv4 only, so the IPv6 half of the rule is decided and tested, and no datagram uses it yet.

**TCP can follow, as its own kind.** `net.tcp.connectLan` and `tcp.connect.lan` would take the same port list and the same
address rule, and an app that holds this grant would still be asked. "Talk to" is true of both, so asked together they can
share one row, as the two network listeners do. What needs its own decision is that TCP opens the settings pages of
routers and cameras, many with a password nobody changed: the explanation must say so.

## Reversibility

- **Cost to reverse:** moderate. Apps that declared the field lose their direct path at home, and the ledger drops a kind.
- **What would make us revisit:** apps that ask for it without a peer or a device to reach, or a home device harmed
  through it: then a person picks the device, or the grant is held to devices that answered.
