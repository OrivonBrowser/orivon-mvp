// `window.nostr`, answered as the page's own code calls. `src/wallet/nostr/nip07.ts` says what a request asks for and whether the Account's
// answer is the event that was asked about; this carries it out through `CompatTools`, so a grant, a decline, a deadline and the confirm
// sheet are the ones `orivon.use` has, for the origin the transport read from the sending frame. It holds no key, no account and no
// grant of its own, never calls as an internal party, and asks for each group at the first call that needs it. `orivon.id.requestIdentity`
// asks for the same code string, 'NOSTR_0_1', so the two doors share their rows and one switch ends both.
import { isOrivonErrorLike } from '../../broker/errors.js'
import type { CompatHandler, CompatTools } from '../../broker/transport/control-ctx.js'
import type { CompatReply } from '../../broker/transport/compat-validation.js'
import { NostrRequestError, declined, errorOfOrivon, keyOfAnswer, moduleEventOf, planNostrRequest, signedEventOf } from '../../wallet/nostr/nip07.js'
import type { NostrPlan } from '../../wallet/nostr/nip07.js'
import { pageKeyOf } from './compat-page.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

const CODE = 'NOSTR_0_1'
type Row = readonly [code: string, group: string]
const PUBLIC_KEY: Row = [CODE, 'public-key']
/** The right to ask for signatures; the sheet still draws on every one. */
const SIGN: Row = [CODE, 'sign']
const ENCRYPT: Row = [CODE, 'encrypt']

export interface NostrCompatDeps {
  /** Whether an Account answers for `NOSTR_0_1` in this window now (`useRouter.hasProvider`). */
  readonly provided: (origin: string) => boolean
  /** Resolves when the Accounts that are on have been read for the first time and the wallet has followed them, so an Account whose host is still starting is not taken for none. Left out, a request that finds none is told so at once. */
  readonly settled?: () => Promise<void>
  /** Why none does, from the window's runtime and the wallet's own state; asked only when `provided` is false. */
  readonly whyUnavailable: () => WalletUnavailable
  readonly notice: WalletNotice
}

/** Resolves when `open` settles or `signal` aborts, whichever is first; never rejects. */
function untilSettledOrAborted (open: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const stop = (): void => {
      signal.removeEventListener('abort', stop)
      resolve()
    }
    signal.addEventListener('abort', stop, { once: true })
    open.then(stop, stop)
  })
}

const failure = (error: unknown): CompatReply => {
  if (error instanceof NostrRequestError) return { ok: false, code: error.code, message: error.message }
  if (isOrivonErrorLike(error)) {
    const mapped = errorOfOrivon(error.code)
    return { ok: false, code: mapped.code, message: mapped.message }
  }
  console.error('[wallet] a Nostr request failed:', error)
  return { ok: false, code: 'internal', message: 'Internal error' }
}

export function createNostrCompat (deps: NostrCompatDeps): CompatHandler {
  // One question at a time per tab and site: a second call that needs a row waits for the question that is open and then looks again, so
  // a client that fires several requests at login is answered as one that waited, and is never refused for asking while the person reads.
  const asking = new Map<unknown, Map<string, Promise<void>>>()

  function openAsk (tools: CompatTools, origin: string): Promise<void> | undefined {
    const tab = pageKeyOf(tools.caller)
    return tab === undefined ? undefined : asking.get(tab)?.get(origin)
  }

  function ask (tools: CompatTools, origin: string, codes: readonly string[], groups: readonly string[]): Promise<void> {
    const started = tools.ask(codes, groups)
    const tab = pageKeyOf(tools.caller)
    if (tab === undefined) return started
    const byOrigin = asking.get(tab) ?? new Map<string, Promise<void>>()
    asking.set(tab, byOrigin)
    const settled = started.then(() => {}, () => {})
    byOrigin.set(origin, settled)
    const done = (): void => {
      if (byOrigin.get(origin) === settled) byOrigin.delete(origin)
      if (byOrigin.size === 0 && asking.get(tab) === byOrigin) asking.delete(tab)
    }
    settled.then(done, done)
    return started
  }

  /** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
  async function needs (origin: string, tools: CompatTools, rows: readonly Row[]): Promise<void> {
    const missing = (): Row[] => rows.filter(([code, group]) => !tools.holds(code, group))
    let open = openAsk(tools, origin)
    while (open !== undefined && missing().length > 0) {
      await untilSettledOrAborted(open, tools.abandoned)
      if (tools.abandoned.aborted) throw declined()
      open = openAsk(tools, origin)
    }
    const lacking = missing()
    if (lacking.length === 0) return
    await ask(tools, origin, [...new Set(lacking.map(([code]) => code))], [...new Set(lacking.map(([, group]) => group))])
    if (tools.abandoned.aborted || missing().length > 0) throw declined()
  }

  // A notice is shown once per tab and site: requests that arrive while it is open join it and are answered when the person closes it.
  const noticing = new Map<unknown, Map<string, Promise<void>>>()

  /** The codes and groups of the question a request would put, which a notice in its place is remembered under. */
  const askedBy = (rows: readonly Row[]): { codes: string[], groups: string[] } => ({ codes: [...new Set(rows.map(([code]) => code))], groups: [...new Set(rows.map(([, group]) => group))] })

  /** The notice, holding the place a question would take and ending as a question does, and remembered as its Not now would be, so a page cannot tell this window from one with a wallet by what happens beside it or by how long it waits. */
  async function showNotice (origin: string, tools: CompatTools, rows: readonly Row[]): Promise<void> {
    const release = tools.holdQuestion()
    const ends = tools.noticeSignal()
    try {
      await deps.notice(deps.whyUnavailable(), origin, tools.caller, ends)
    } finally {
      release()
    }
    const { codes, groups } = askedBy(rows)
    if (!ends.aborted) tools.decline(codes, groups)
  }

  /** The notice a window with no Account shows, closed by the person; then the decline a page reads from a person who said no, at once for a repeat. */
  async function available (origin: string, tools: CompatTools, rows: readonly Row[]): Promise<void> {
    if (deps.provided(origin)) return
    await deps.settled?.()
    if (deps.provided(origin)) return
    const asked = askedBy(rows)
    if (tools.declined(asked.codes, asked.groups)) throw declined()
    const tab = pageKeyOf(tools.caller)
    if (tab === undefined) {
      await showNotice(origin, tools, rows)
    } else {
      const byOrigin = noticing.get(tab) ?? new Map<string, Promise<void>>()
      noticing.set(tab, byOrigin)
      let open = byOrigin.get(origin)
      if (open === undefined) {
        open = showNotice(origin, tools, rows)
        byOrigin.set(origin, open)
        const done = (): void => {
          byOrigin.delete(origin)
          if (byOrigin.size === 0 && noticing.get(tab) === byOrigin) noticing.delete(tab)
        }
        open.then(done, done)
      }
      await open
    }
    throw declined()
  }

  async function ownKey (tools: CompatTools): Promise<string> {
    return keyOfAnswer(await tools.call(CODE, 'getPublicKey', []))
  }

  async function carryOut (plan: NostrPlan, origin: string, tools: CompatTools): Promise<unknown> {
    switch (plan.kind) {
      case 'value': return plan.value
      case 'public-key': {
        await available(origin, tools, [PUBLIC_KEY])
        await needs(origin, tools, [PUBLIC_KEY])
        return await ownKey(tools)
      }
      case 'sign': {
        await available(origin, tools, [PUBLIC_KEY, SIGN])
        // The key is asked with the right to sign: the signed event carries it back to the page, so the row discloses nothing the call does not, and the key is what
        // the page's own claim and the Account's answer are held against.
        await needs(origin, tools, [PUBLIC_KEY, SIGN])
        const key = await ownKey(tools)
        if (plan.pubkey !== undefined && plan.pubkey !== key) throw new NostrRequestError('invalid', 'The event names another public key than the one this site was given.')
        // The page may have given up while the question was open: no sheet is drawn for a call nobody reads.
        if (tools.abandoned.aborted) throw declined()
        return await signedEventOf(plan.event, await tools.call(CODE, 'signEvent', [moduleEventOf(plan.event)]), key)
      }
      case 'cipher': {
        await available(origin, tools, [ENCRYPT])
        await needs(origin, tools, [ENCRYPT])
        if (tools.abandoned.aborted) throw declined()
        const text = await tools.call(CODE, plan.direction === 'encrypt' ? 'nip44Encrypt' : 'nip44Decrypt', [plan.peer, plan.text])
        if (typeof text !== 'string') throw errorOfOrivon('internal')
        return text
      }
    }
  }

  return async (origin, request, tools) => {
    try {
      return { ok: true, result: await carryOut(planNostrRequest(request.method, request.params), origin, tools) }
    } catch (error) {
      return failure(error)
    }
  }
}
