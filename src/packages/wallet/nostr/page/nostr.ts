// `page` of the Nostr Crypto for the door `nostr`: what a request of `window.nostr` asks (`./nip07.ts`) carried out as steps the browser does as the page's own calls, so a grant, a
// decline and the confirmation sheet are the ones `orivon.use` has for the page's site. It holds no key, no account and no grant of its own, and asks for each group at the first call that
// needs it. `orivon.id.requestIdentity` asks for the same code, so the two doors share their rows and one switch ends both.
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { NOSTR_CODE } from '../../../../wallet/nostr/nostr-code.js'
import { PageFailure, isStepFailed, runPage } from '../../integration/page-steps.js'
import type { Ending, PageError, PageRequest, PageStep, Program, Row, Steps } from '../../integration/page-steps.js'
import { NostrRequestError, declined, errorOfOrivon, keyOfAnswer, moduleEventOf, planNostrRequest, signedEventOf } from './nip07.js'

export const NOSTR_DOOR_NAME = 'nostr'

const PUBLIC_KEY: Row = [NOSTR_CODE, 'public-key']
/** The right to ask for signatures; the sheet still draws on every one. */
const SIGN: Row = [NOSTR_CODE, 'sign']
const ENCRYPT: Row = [NOSTR_CODE, 'encrypt']

const toError = (error: NostrRequestError): PageError => ({ code: error.code, message: error.message })
const INTERNAL: PageError = { code: 'internal', message: 'Internal error' }

function refusal (error: unknown): PageError {
  if (error instanceof NostrRequestError) return toError(error)
  if (isStepFailed(error)) return toError(errorOfOrivon(error.code))
  console.error('[wallet] a Nostr request failed:', error)
  return INTERNAL
}

/** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
async function needs (steps: Steps, rows: readonly Row[]): Promise<void> {
  const missing = rows.filter(([code, group]) => !steps.holds(code, group))
  if (missing.length === 0) return
  await steps.ask(missing)
  if (!rows.every(([code, group]) => steps.holds(code, group))) throw declined()
}

/** The arguments the page's own functions hand on: an event alone, a key and a text for a private message, nothing otherwise. */
function paramsOf (method: string, args: readonly unknown[]): unknown {
  if (method === 'signEvent') return [args[0]]
  if (method === 'nip44.encrypt' || method === 'nip44.decrypt') return [args[0], args[1]]
  return undefined
}

async function request (steps: Steps, asked: PageRequest): Promise<Ending> {
  // A call with more arguments than NIP-07 gives is read as the page's own wrapper reads it: the extras are dropped.
  const plan = planNostrRequest(asked.method, paramsOf(asked.method, asked.args))
  const ownKey = async (): Promise<string> => keyOfAnswer(await steps.call(NOSTR_CODE, 'getPublicKey', []))
  const answer = (value: unknown): Ending => ({ do: 'answer', value })
  switch (plan.kind) {
    case 'value': return answer(plan.value)
    case 'public-key':
      await needs(steps, [PUBLIC_KEY])
      return answer(await ownKey())
    case 'sign': {
      // The key is asked with the right to sign: the signed event carries it back to the page, so the row discloses nothing the call does not, and the key is what
      // the page's own claim and the Account's answer are held against.
      await needs(steps, [PUBLIC_KEY, SIGN])
      const key = await ownKey()
      if (plan.pubkey !== undefined && plan.pubkey !== key) throw new NostrRequestError('invalid', 'The event names another public key than the one this site was given.')
      const signed = await steps.call(NOSTR_CODE, 'signEvent', [moduleEventOf(plan.event)])
      // The check is asynchronous, so it is read as the host's own work: a later run of this program reads the same answer.
      const read = await steps.read(async () => {
        try {
          return { event: await signedEventOf(plan.event, signed, key) as unknown as Record<string, never> }
        } catch (error) {
          if (!(error instanceof NostrRequestError)) throw error
          return { code: error.code, message: error.message }
        }
      }) as { readonly event?: unknown, readonly code?: string, readonly message?: string }
      if (read.event === undefined) throw new PageFailure({ code: read.code ?? INTERNAL.code, message: read.message ?? INTERNAL.message })
      return answer(read.event)
    }
    case 'cipher': {
      await needs(steps, [ENCRYPT])
      const text = await steps.call(NOSTR_CODE, plan.direction === 'encrypt' ? 'nip44Encrypt' : 'nip44Decrypt', [plan.peer, plan.text])
      if (typeof text !== 'string') throw errorOfOrivon('internal')
      return answer(text)
    }
  }
}

export function createNostrPage (): (context: IntegrationCallContext, coin: unknown, door: unknown, event: unknown, state: unknown) => Promise<PageStep> {
  const program: Program = async (steps, start) => start.kind === 'request' ? await request(steps, start) : { do: 'events', value: [], told: null }
  return async (_context, coin, door, event, state) => {
    if (coin !== NOSTR_CODE || door !== NOSTR_DOOR_NAME || typeof event !== 'string' || (state !== null && typeof state !== 'string')) return { do: 'fail', error: JSON.stringify(INTERNAL) }
    return await runPage(event, state, program, refusal, INTERNAL)
  }
}
