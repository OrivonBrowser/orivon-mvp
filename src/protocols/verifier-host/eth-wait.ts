// Tells the shell that a resolution is waiting on the Ethereum node, so the toolbar can say "Asking your Ethereum node..." while
// a slow name loads. The resolver reads Ethereum inside this process (the speed shortcut of two built-ins sharing one), which would
// otherwise leave the wait invisible; the shell records it as the call it stands for.

import type { NameResolver } from '../resolution/providers.js'
import { ETH_READONLY_CODE } from './protocol.js'
import type { FromHost } from './protocol.js'

let nextId = 1

/** Runs `work` with a wait on the Ethereum read-only code reported around it, whether it answers or fails. */
export async function whileAskingEthereum<T> (post: (message: FromHost) => void, name: string, work: () => Promise<T>): Promise<T> {
  const id = nextId++
  const onBehalfOf = `load of ${name}`
  post({ type: 'code-wait', id, code: ETH_READONLY_CODE, onBehalfOf, state: 'start' })
  try {
    return await work()
  } finally {
    post({ type: 'code-wait', id, code: ETH_READONLY_CODE, onBehalfOf, state: 'end' })
  }
}

/**
 * `resolver`, with the wait on Ethereum reported around each of its resolutions. Only while `reporting` holds: a node main reaches is
 * waited on as a call through the standards, which main records itself, and the same wait would then be counted twice.
 */
export function reportingEthWait (resolver: NameResolver, post: (message: FromHost) => void, reporting: () => boolean = () => true): NameResolver {
  return { ...resolver, resolve: async (name, signal, report, options) => reporting() ? await whileAskingEthereum(post, name, async () => await resolver.resolve(name, signal, report, options)) : await resolver.resolve(name, signal, report, options) }
}
