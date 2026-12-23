// What a bridge does with a host, which is the whole of its decision: a host the name table puts on the integration path goes to the name chain's
// opener (the one every front for the sessions that follow the computer has), a name under a found domain is refused before anything is asked, and every other
// host goes to the road the computer's own setting gives it. A proxy of the computer's that answers a sign-in is
// told to `onSignIn`, which puts the sessions back on the system's own handling of it: Orivon passes no sign-in on. Electron-free over the calls it is handed.

import type { Socket } from 'node:net'
import type { NamePath } from '../../../protocols/name-router.js'
import { FOUND_NAME_REFUSED, isFoundName } from '../found-names.js'
import type { IsFoundName } from '../found-names.js'
import { FrontRefusal } from '../front.js'
import type { ForwardJudge, FrontTarget } from '../front.js'
import { asChromiumReads } from '../name-relay/relay-opener.js'
import { answersPerConnection } from '../../../broker/route/proxy-authorization.js'
import { RelayRefusal } from '../name-relay/relay-failures.js'
import type { RefusalWord } from '../name-relay/relay-failures.js'

/** The host a session's request is made to so that the bridge's sign-in is answered in advance (`../bridge-priming.ts`): the bridge refuses it, counts nothing and asks nobody, and no site has the name. */
export const BRIDGE_PRIMING_HOST = 'priming.bridge.orivon.invalid'

/** What the connection that met the sign-in is refused with, and the page of a plain http request shows. */
export const BRIDGE_SIGN_IN = 'Your computer\'s proxy asks for a sign-in, which Orivon cannot pass on. Orivon now leaves your proxy\'s sign-in to your computer: load the page again.'
const NOT_REACHED = 'Orivon could not reach this site.'

/** What the opener tells the counts: a connection of an ordinary host that was carried, a refusal in a fixed word, a sign-in met. */
export interface BridgeCounting {
  readonly ordinary: () => void
  readonly refused: (word: RefusalWord) => void
  readonly signIn: () => void
}

export interface BridgeOpenerDeps {
  /** The path the name table gives a host. */
  readonly pathOf: (host: string) => NamePath
  /** The name chain's opener for a host on the integration path. */
  readonly integration: (target: FrontTarget) => Promise<Socket>
  /** The road the computer's own setting gives any other host. `forwarded` is what a plain http request sent to an HTTP proxy as it is has its answer judged by. */
  readonly ordinary: (target: FrontTarget, forwarded: ForwardJudge) => Promise<Socket>
  /** The computer's proxy asked for a sign-in; `connectionBased` says its challenge is one only a connection can answer (NTLM, Negotiate). May be called more than once. */
  readonly onSignIn: (connectionBased: boolean) => void
  readonly counts: BridgeCounting
  /** Whether a host is a name under a domain found for a proxy or a tunnel integration, which only its carrier looks up: the browser's record unless given. */
  readonly found?: IsFoundName
}

export function createBridgeOpener (deps: BridgeOpenerDeps): (target: FrontTarget) => Promise<Socket> {
  const found = deps.found ?? isFoundName
  const refuse = (reason: string, word: RefusalWord): never => {
    deps.counts.refused(word)
    throw new FrontRefusal(403, reason)
  }

  /** The computer's proxy asked for a sign-in: counted, told, and refused with the sentence for it. */
  function signedOut (connectionBased: boolean): RelayRefusal {
    deps.counts.signIn()
    deps.onSignIn(connectionBased)
    deps.counts.refused('sign-in')
    return new RelayRefusal('sign-in', 502, BRIDGE_SIGN_IN)
  }

  /** What a plain http request sent to an HTTP proxy as it is, which answers 407 where a `CONNECT` would have been refused with it, comes to. */
  const answered: ForwardJudge = (status, challenges) => status === 407 ? signedOut(answersPerConnection(challenges)) : undefined

  /** `road`'s socket; the sign-in is told, and every other refusal passes as it is, a failure with no reason as one that did not reach the site. */
  async function through (road: () => Promise<Socket>): Promise<Socket> {
    try {
      return await road()
    } catch (error) {
      if (error instanceof RelayRefusal) {
        if (error.word === 'sign-in') throw signedOut(error.connectionBased)
        deps.counts.refused(error.word)
        throw error
      }
      throw error instanceof FrontRefusal ? error : new FrontRefusal(502, NOT_REACHED)
    }
  }

  return async (asked) => {
    const target = asChromiumReads(asked)
    if (target === undefined) return refuse(NOT_REACHED, 'refused')
    const { host } = target
    if (host === BRIDGE_PRIMING_HOST) throw new FrontRefusal(403, NOT_REACHED)
    // A name under a found domain is no name to ask a chain about or the computer's proxy to carry: its carrier alone looks it up.
    if (found(host)) return refuse(FOUND_NAME_REFUSED, 'refused')
    if (deps.pathOf(host) === 'integration') return await through(async () => await deps.integration(target))
    const socket = await through(async () => await deps.ordinary(target, answered))
    deps.counts.ordinary()
    return socket
  }
}
