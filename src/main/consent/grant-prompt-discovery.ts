// The row for `udp.discovery`, which has no patterns to render: the grant is
// the whole of the local network, or nothing.

import type { CapabilityGrantSummary } from './grant-prompt-connect.js'
import { WARNING_MARK } from './grant-prompt-connect.js'

export function describeDiscoveryGrant (): CapabilityGrantSummary {
  return {
    warning: true,
    message: `${WARNING_MARK}Find and talk to other devices on your local network`,
    explanation: 'This site can learn which devices are on your network (printers, speakers, TVs, other computers), send them messages, answer their searches and announce itself to them.'
  }
}
