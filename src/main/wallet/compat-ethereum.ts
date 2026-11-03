// `window.ethereum`, answered as the page's own code calls. `src/wallet/compat/eip1193.ts` says what a request asks for; this carries it
// out through `CompatTools`, so a grant, a decline, a deadline and a confirm sheet are the ones `orivon.use` has, for the origin the
// transport read from the sending frame. It holds no key, no account and no grant of its own, and never calls as an internal party.
import { isOrivonErrorLike } from '../../broker/errors.js'
import type { CompatTools, CompatHandler } from '../../broker/transport/control-ctx.js'
import type { CompatReply } from '../../broker/transport/compat-validation.js'
import {
  ProviderRpcError, errorOfOrivon, hexOfBytes, internalError, isAddress, permissionsOf, planRequest, sameAddress, unauthorized, userRejected
} from '../../wallet/compat/eip1193.js'
import type { EthereumPlan } from '../../wallet/compat/eip1193.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

const ACCOUNTS = 'ETH_0_1'
const NETWORK = 'ETH_NET_0_1'
/** What a connect gives: the addresses, and the network reads only. A broadcast is asked at the call that sends. */
const CONNECT: readonly Row[] = [[ACCOUNTS, 'addresses'], ['ETH_NET_0_1_READONLY', 'read']]
const SIGN: readonly Row[] = [[ACCOUNTS, 'sign']]
const SEND: readonly Row[] = [[ACCOUNTS, 'sign'], [NETWORK, 'broadcast']]
/** Every row this shim asks for, so a revoke leaves nothing behind. */
const ALL: readonly Row[] = [...CONNECT, ...SEND]

type Row = readonly [code: string, group: string]

export interface EthereumCompatDeps {
  /** Whether an Account answers for `ETH_0_1` in this window now (`useRouter.hasProvider`). */
  readonly provided: (origin: string) => boolean
  /** Why none does, from the window's runtime and the wallet's own state; asked only when `provided` is false. */
  readonly whyUnavailable: () => WalletUnavailable
  readonly notice: WalletNotice
  /** The origin took its connection back: the wallet keeps the mark that stops a Level 4 site connecting itself again until the person allows it. */
  readonly disconnected?: ((origin: string) => void) | undefined
}

const failure = (error: unknown): CompatReply => {
  if (error instanceof ProviderRpcError) return { ok: false, code: error.code, message: error.message }
  if (isOrivonErrorLike(error)) {
    const mapped = errorOfOrivon(error.code)
    return { ok: false, code: mapped.code, message: mapped.message }
  }
  console.error('[wallet] an Ethereum request failed:', error)
  const mapped = internalError()
  return { ok: false, code: mapped.code, message: mapped.message }
}

const heldAll = (tools: CompatTools, rows: readonly Row[]): boolean => rows.every(([code, group]) => tools.holds(code, group))

export function createEthereumCompat (deps: EthereumCompatDeps): CompatHandler {
  // A tab that asks to connect while its own connect is open joins it, and is answered when it is, so a page cannot read from the
  // timing or the count of its requests whether a notice or a question is on screen.
  const connecting = new Map<unknown, Map<string, Promise<readonly string[]>>>()

  /** Asks for the rows not held yet, in one question, and refuses unless every one is held afterwards. */
  async function needs (tools: CompatTools, rows: readonly Row[]): Promise<void> {
    const missing = rows.filter(([code, group]) => !tools.holds(code, group))
    if (missing.length === 0) return
    await tools.ask([...new Set(missing.map(([code]) => code))], [...new Set(missing.map(([, group]) => group))])
    if (tools.abandoned.aborted || !heldAll(tools, rows)) throw userRejected()
  }

  async function addressesOf (tools: CompatTools): Promise<readonly string[]> {
    const list = await tools.call(ACCOUNTS, 'getAddresses', [])
    return Array.isArray(list) ? list.filter(isAddress) : []
  }

  /** Accounts the origin already holds; none when it is not connected. It never starts a connect. */
  async function given (tools: CompatTools): Promise<readonly string[]> {
    if (!tools.holds(ACCOUNTS, 'addresses')) return []
    try {
      return await addressesOf(tools)
    } catch (error) {
      if (isOrivonErrorLike(error) && (error.code === 'denied' || error.code === 'revoked')) return []
      throw error
    }
  }

  async function connect (origin: string, tools: CompatTools): Promise<readonly string[]> {
    if (!deps.provided(origin)) {
      // The notice takes the place a question would, so a page cannot tell this window from one with a wallet by what happens beside it.
      const release = tools.holdQuestion()
      try {
        await deps.notice(deps.whyUnavailable(), origin, tools.caller, tools.abandoned)
      } finally {
        release()
      }
      throw userRejected()
    }
    await needs(tools, CONNECT)
    const addresses = await addressesOf(tools)
    if (addresses.length === 0) throw userRejected()
    return addresses
  }

  function joinedConnect (origin: string, tools: CompatTools): Promise<readonly string[]> {
    const tab = tools.caller.id
    if (tab === undefined) return connect(origin, tools)
    const byOrigin = connecting.get(tab) ?? new Map<string, Promise<readonly string[]>>()
    connecting.set(tab, byOrigin)
    const open = byOrigin.get(origin)
    if (open !== undefined) return open
    const started = connect(origin, tools)
    byOrigin.set(origin, started)
    const done = (): void => {
      byOrigin.delete(origin)
      if (byOrigin.size === 0 && connecting.get(tab) === byOrigin) connecting.delete(tab)
    }
    started.then(done, done)
    return started
  }

  /** The address the origin was given that the page named, else the one it holds: never an address only the page knows. */
  async function addressFor (tools: CompatTools, claimed: string | undefined): Promise<string> {
    const held = await given(tools)
    const found = claimed === undefined ? held[0] : held.find((address) => sameAddress(address, claimed))
    if (found === undefined) throw unauthorized()
    return found
  }

  async function signed (tools: CompatTools, fn: string, args: readonly unknown[]): Promise<Uint8Array> {
    const bytes = await tools.call(ACCOUNTS, fn, args)
    if (!(bytes instanceof Uint8Array)) throw userRejected()
    return bytes
  }

  async function carryOut (plan: EthereumPlan, origin: string, tools: CompatTools): Promise<unknown> {
    switch (plan.kind) {
      case 'value': return plan.value
      case 'accounts': return [...await given(tools)]
      case 'permissions': return permissionsOf(origin, await given(tools))
      case 'connect': {
        const addresses = await joinedConnect(origin, tools)
        return plan.answer === 'accounts' ? [...addresses] : permissionsOf(origin, addresses)
      }
      case 'revoke': {
        const took = ALL.map(([code, group]) => tools.revoke(code, group)).some(Boolean)
        // An origin that held nothing leaves no mark: a page with no grant cannot make the wallet write state.
        if (took) deps.disconnected?.(origin)
        return null
      }
      case 'sign-message': {
        await addressFor(tools, plan.address)
        await needs(tools, SIGN)
        return hexOfBytes(await signed(tools, 'signMessage', [plan.message]))
      }
      case 'sign-typed': {
        await addressFor(tools, plan.address)
        await needs(tools, SIGN)
        return hexOfBytes(await signed(tools, 'signTypedData', [plan.typedData]))
      }
      case 'send': {
        const from = await addressFor(tools, plan.from)
        await needs(tools, SEND)
        const raw = await signed(tools, 'signTransaction', [{ ...plan.transaction, from }])
        // The page may have given up, or left, while the sheet was open: its retry would be a second transaction, so nothing is sent once its hash cannot reach it.
        if (tools.abandoned.aborted || !tools.caller.stillOn(origin)) throw userRejected()
        const hash = await tools.call(NETWORK, 'sendRawTransaction', [raw])
        if (typeof hash !== 'string') throw internalError()
        return hash
      }
    }
  }

  return async (origin, request, tools) => {
    try {
      return { ok: true, result: await carryOut(planRequest(request), origin, tools) }
    } catch (error) {
      return failure(error)
    }
  }
}
