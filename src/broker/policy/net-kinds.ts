// The capability kinds that give an origin a socket of any sort: a connect, a listen, a datagram bind or a send. One list, read by what must
// ask "does this holder hold any network at all"; the checks of each kind are the broker's own and are not here.
import type { CapabilityKind } from '../../contracts/index.js'

export const NET_CAPABILITY_KINDS: readonly CapabilityKind[] = ['tcp.connect', 'tcp.listen.local', 'tcp.listen.network', 'udp.bind.local', 'udp.bind.network', 'udp.send', 'udp.discovery', 'https.connect']
