// The capability kinds that give a principal a socket of any sort: a connect, a listen, a datagram bind or a send. One list, read by what must
// ask "does this holder hold any network at all" (a component's host deciding whether to give its Worker sockets, an install deciding whether a
// declaration may name them); the checks of each kind are the broker's own and are not here.
import type { CapabilityKind } from '../../contracts/index.js'

export const NET_CAPABILITY_KINDS: readonly CapabilityKind[] = ['tcp.connect', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network', 'udp.send', 'udp.send.lan', 'udp.discovery', 'https.connect']

/** Whether `kind` is one of the kinds that gives a socket. */
export function isNetKind (kind: CapabilityKind): boolean {
  return NET_CAPABILITY_KINDS.includes(kind)
}
