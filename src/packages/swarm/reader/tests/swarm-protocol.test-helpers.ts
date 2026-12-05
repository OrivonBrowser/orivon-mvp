// Swarm as a protocol descriptor, for the specs of the layers that name a scheme's protocol (the address table, the walk's scheme lookups). The browser itself holds no such protocol: the reader is
// the package's integration (`../row.ts`).
import { describeProtocol } from '../../../../protocols/protocol.js'

/** `bzz://<reference>`: Swarm content, named by the address of its root chunk. */
export const SWARM = describeProtocol({
  id: 'swarm',
  schemes: ['bzz'],
  topLevelDomains: [],
  loadingScreen: { title: 'Loading from Swarm', detail: 'Every chunk is checked against its content address before it is shown.' }
})
