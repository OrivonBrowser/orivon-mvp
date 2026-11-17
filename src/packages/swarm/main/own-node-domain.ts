// What the Swarm package's page may ask about the node the person named: how it stands, to check an address and keep it, to choose which node publishes, and to
// forget it. A private window has no such node, and a page other than the package's cannot ask. The token is only ever an argument of a check: no reply
// holds it.

import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { NodeKind } from '../../../main/swarm-publish/ports.js'
import type { OwnNode } from '../../../main/swarm-publish/own-node/service.js'

export interface OwnNodeDomainDeps {
  /** The service of this process, or undefined before the publisher is installed. */
  readonly node: () => OwnNode | undefined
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
      switch (type) {
        case 'view': return await service.view()
        case 'check': return await service.check({ url, token })
        case 'choose': return await service.choose(node as NodeKind)
        default: return await service.forget()
      }
    }
  }
}
