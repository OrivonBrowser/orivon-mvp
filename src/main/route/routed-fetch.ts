// A GET made by the main process through an app's route, answered as a `Response`. `Session.fetch` cannot be used for it:
// the application's `login` event is not raised for a request without web contents, so the front's proxy challenge
// would end the request as a 407. `net.request` takes a `login` listener of its own (`createRequestFetch`).
// Electron-free: the caller hands in `net`.

import type { Net, Session } from 'electron'
import { createRequestFetch } from '../../loader/electron/request-fetch.js'
import { asOwnRead, getByHop } from '../../loader/fetch/own-read.js'
import { answerRouteChallenge } from './lookup-session.js'
import { decideBeforeOwnRead } from './own-read-decision.js'

/**
 * Rejects with the signal's reason when it fires, and with the request's error when it fails. A read of a host the verifier
 * serves carries the mark of the shell's own reads, as every other read the main process makes of such a host does: it must
 * not be handed to the handler of an app served at that name: the route's front decides a name nobody has decided before the mark is given.
 * Each redirect of such a read decides the mark anew.
 */
export async function fetchThroughRoute (net: Pick<Net, 'request'>, session: Session, url: string, signal: AbortSignal): Promise<Response> {
  const fetch = createRequestFetch({ net, session, answer: answerRouteChallenge })
  return await getByHop(url, async (target, redirect) => {
    await decideBeforeOwnRead(session, target)
    return await fetch(target, { signal, redirect, headers: asOwnRead(target) })
  })
}
