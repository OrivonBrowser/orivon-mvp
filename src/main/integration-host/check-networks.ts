// The networks a test brings to the host an install starts to test an integration. That host has no network of its own and holds no grant, so a
// code it uses is answered here by the network its test names, never by the router's providers or the person's nodes: a vector that reads a chain
// is run against the chain the test describes, whoever the person's nodes are and whether or not they are up. Only a host expected by an install
// is given one (`channel-hub.ts`), and only for a code the integration declares it uses (the channel checks that before it asks any door).
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { UseAuthorization, UseRouter } from '../../broker/use-contracts.js'
import { topLevel } from '../../standards/call-context.js'
import type { CheckNetworks } from '../integrations/node-hosting.js'
import type { ChannelDoors } from './channel-types.js'

export interface CheckSeats {
  readonly principal: Principal
  readonly router: UseRouter
  readonly doors: ChannelDoors
  /** The functions of a code, as the standard names them for the groups it covers. */
  readonly functionsOf: (code: string) => readonly string[]
  /** The deadline the standard declares for a function, in milliseconds; undefined when it declares none. */
  readonly deadlineMsOf: (code: string, fn: string) => number | undefined
  readonly now: () => number
}

/**
 * The router and the doors of a host that is tested, with each code in `networks` answered by its network and every other code left to `seats`. A function the code's standard
 * does not hold is refused `denied`, a network that fails ends the call `unavailable` as the router ends a call no provider answers, and a function that streams is not carried.
 */
export function withCheckNetworks (networks: CheckNetworks, seats: CheckSeats): { readonly router: UseRouter, readonly doors: ChannelDoors } {
  const { principal, router, doors } = seats
  const networkOf = (code: string): CheckNetworks[string] | undefined => Object.hasOwn(networks, code) ? networks[code] : undefined
  const authorization = (code: string, fn: string): UseAuthorization => ({
    caller: principal,
    code,
    fn,
    deadlineAt: topLevel(principal, seats.now(), seats.deadlineMsOf(code, fn)).deadlineAt,
    stillGranted: () => true,
    signal: new AbortController().signal,
    release: () => undefined
  })
  const stream = router.stream
  return {
    router: {
      hasProvider: (code, caller) => networkOf(code) !== undefined || router.hasProvider(code, caller),
      call: async (call, abandoned) => {
        const network = networkOf(call.code)
        if (network === undefined) return await router.call(call, abandoned)
        try {
          return await network(call.fn, call.args)
        } catch {
          throw fail('unavailable', 'the test network does not answer this')
        }
      },
      ...(stream === undefined
        ? {}
        : {
            stream: async (call, abandoned) => {
              if (networkOf(call.code) !== undefined) throw fail('unavailable', 'the test network carries no stream')
              return await stream.call(router, call, abandoned)
            }
          })
    },
    doors: {
      ...doors,
      handleFor: (code, options) => networkOf(code) === undefined ? doors.handleFor(code, options) : { code, functions: seats.functionsOf(code) },
      authorize: (code, fn, args, chainRoot) => {
        if (networkOf(code) === undefined) return doors.authorize(code, fn, args, chainRoot)
        if (!seats.functionsOf(code).includes(fn)) throw fail('denied', 'this function is not one the test network answers')
        return authorization(code, fn)
      }
    }
  }
}
