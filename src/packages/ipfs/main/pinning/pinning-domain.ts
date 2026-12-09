// What the IPFS package's page may ask about the pinning service: how the connection reads, set one up and forget it. A command that is not one of these three,
// or is missing a text, is not answered, as every internal domain does for a shape it does not know.

import type { InternalDomain } from '../../../../main/pages/internal-ipc.js'
import type { PinningView } from '../../pinning/pinning-connection.js'
import type { PinningSetup } from '../../pinning/pinning-setup.js'

export interface PinningDomainDeps {
  /** Undefined until the standards have started; the page is then told no service is set. */
  readonly setup: () => PinningSetup | undefined
  /** Tells the open pages the connection changed. */
  readonly changed: (view: PinningView) => void
}

const NOT_SET: PinningView = { set: false, persistent: false }

function fieldsOf (command: unknown): { type?: unknown, url?: unknown, gateway?: unknown, token?: unknown } {
  return typeof command === 'object' && command !== null ? command as { type?: unknown, url?: unknown, gateway?: unknown, token?: unknown } : {}
}

export function pinningDomain ({ setup, changed }: PinningDomainDeps): InternalDomain {
  return {
    pages: ['package-gui'],
    handle: async (command) => {
      const { type, url, gateway, token } = fieldsOf(command)
      if (type !== 'view' && type !== 'connect' && type !== 'forget') return undefined
      const pinning = setup()
      if (type === 'view') return pinning === undefined ? NOT_SET : await pinning.view()
      if (pinning === undefined) return { ok: false, field: 'service', reason: 'the browser is still starting' }
      let answer
      if (type === 'forget') answer = await pinning.forget()
      else {
        if (typeof url !== 'string' || typeof token !== 'string' || (gateway !== undefined && typeof gateway !== 'string')) return undefined
        answer = await pinning.connect({ url, gateway: gateway ?? '', token })
      }
      if (answer.ok) changed(answer.view)
      return answer
    }
  }
}
