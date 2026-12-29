// `net.udp.sendLan`, split out of ./capabilities.ts (docs/development/code-guidelines.md Rule 2). The decision is the
// broker's own (`lanPortRejection`), so a manifest never declares what the runtime would not honour; this file words it.

import { MIN_UNPRIVILEGED_PORT } from '../../broker/policy/canonical-host.js'
import { lanPortRejection } from '../../broker/policy/lan-send.js'
import { describeValue, reject } from './manifest.js'

export function validateLanPort (pattern: string, field: string): void {
  const rejection = lanPortRejection(pattern)
  if (rejection === null) return
  switch (rejection) {
    case 'unreadable':
      return reject(`${field} is not "*", a port or a port range: ${describeValue(pattern)} (it names no host: it is every device on the person's own network)`)
    case 'privileged':
      return reject(`${field}: ports below ${String(MIN_UNPRIVILEGED_PORT)} are never reached on the person's own network -- got ${describeValue(pattern)}; write "*" or a range from ${String(MIN_UNPRIVILEGED_PORT)}`)
    case 'closed':
      return reject(`${field}: port ${describeValue(pattern)} is never reached on the person's own network; to reach it on one device, write that device's address in udp.send`)
  }
}
