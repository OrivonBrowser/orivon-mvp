// What a host document does with the retirements the browser sends (`forget` messages): each is handed to the function the document registered with `onForget`, one that arrives before the document registers
// is held and handed over when it does, and the browser is told the function received it only once what it returned says so (`forget-settle.ts`). No Electron.
import type { ToIntegration } from '../integrations/host-protocol.js'
import { acknowledgeWhenSettled } from './forget-settle.js'

/** Partitions and site ids of `forget` messages held until the document registers its function. */
const MAX_HELD_FORGET_PARTITIONS = 4096

type Retirement = Extract<ToIntegration, { type: 'forget' }>

export interface ForgetHearing {
  /** Hands `message` to the registered function, or holds it up to `MAX_HELD_FORGET_PARTITIONS` partitions (the oldest past it is let go of unanswered, which leaves it owed by the browser) until one registers. */
  readonly hear: (message: Retirement) => void
  /** Whether a function is registered already. */
  readonly registered: () => boolean
  /** Registers the function and hands it what was held. With `bounded` false the browser waits for the promise it returns as long as it takes, which `forget-settle.ts` says who may ask. */
  readonly register: (handler: (partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => unknown, bounded: boolean) => void
}

/** `acknowledge` tells the browser the function received the retirement `id`. */
export function createForgetHearing (acknowledge: (id: number) => void): ForgetHearing {
  let handler: ((partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => unknown) | undefined
  let bounded = true
  const held: Retirement[] = []
  const hear = (message: Retirement): void => {
    if (handler === undefined) {
      held.push(message)
      while (held.reduce((sum, each) => sum + Math.max(1, each.partitions.length + (each.siteIds?.length ?? 0)), 0) > MAX_HELD_FORGET_PARTITIONS) held.shift()
      return
    }
    acknowledgeWhenSettled(() => handler?.(Object.freeze([...message.partitions]), message.all === true, Object.freeze([...(message.siteIds ?? [])])), () => { acknowledge(message.id) }, bounded)
  }
  return {
    hear,
    registered: () => handler !== undefined,
    register: (registering, within) => {
      handler = registering
      bounded = within
      for (const message of held.splice(0)) hear(message)
    }
  }
}
