// What the Swarm package's page may ask about the node the person named, passed to the node's page that keeps it: how it stands, to check an address and keep it, to choose which node publishes, and to
// forget it. A private window has no such node, and a page other than the package's cannot ask. The token is only ever an argument of a check: no reply
// holds it.

import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { NodeKind } from '../publisher/ports.js'
import type { OwnNodeDoor } from './own-node-relay.js'

export interface OwnNodeDomainDeps {
  /** The door to the node's page, which keeps the node the person named; undefined before the package is registered. */
  readonly node: () => OwnNodeDoor | undefined
  readonly isPrivate: boolean
}

interface Fields { readonly type?: unknown, readonly url?: unknown, readonly token?: unknown, readonly node?: unknown }

const fieldsOf = (command: unknown): Fields => typeof command === 'object' && command !== null ? command as Fields : {}

export function swarmOwnNodeDomain (deps: OwnNodeDomainDeps): InternalDomain {
  return {
    pages: ['package-gui'],
    handle: async (command) => {
      const { type, url, token, node } = fieldsOf(command)
      if (type !== 'view' && type !== 'check' && type !== 'choose' && type !== 'forget') return undefined
      if (type === 'choose' && node !== 'builtin' && node !== 'own') return undefined
      if (deps.isPrivate) return { unavailable: 'private' }
      const service = deps.node()
      if (service === undefined) return { unavailable: 'starting' }
      // A page that has not reported, or does not answer, leaves the package's page as it was.
      const answer = type === 'view' ? service.view() : type === 'check' ? await service.check({ url, token }) : type === 'choose' ? await service.choose(node as NodeKind) : await service.forget()
      return answer ?? { unavailable: 'starting' }
    }
  }
}
