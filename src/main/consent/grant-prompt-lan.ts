// The consent copy for a grant that reaches the devices on the person's own network, split out of
// ./grant-prompt-render.ts (docs/development/code-guidelines.md Rule 2). Pure and I/O-free, like that file.
//
// "Talk to", not "send data to": the sentence is about the devices, and it stays true if a kind that opens connections
// to them is added beside this one.

import type { Pattern } from '../../contracts/index.js'
import { portsPhrase, WARNING_MARK } from './grant-prompt-connect.js'
import type { CapabilityGrantSummary } from './grant-prompt-connect.js'

/** Always a warning: the person never chooses which device, and a device at home often obeys whoever is on its network. */
export function describeLanGrant (ports: readonly Pattern[]): CapabilityGrantSummary {
  const everyPort = ports.length === 0 || ports.includes('*')
  return {
    warning: true,
    message: `${WARNING_MARK}Talk to the devices in your home: your router, printer, TV and anything else on the same network${everyPort ? '' : `, on ${portsPhrase(ports)}`}`,
    explanation: 'It can look for the devices there and send them data without asking you again, and some devices do what anything on their network tells them to. At work or at school it reaches the devices there. Allow it only if this site needs to reach a device near you.'
  }
}
