// The one place the page doors are put together over this process's registry and wallet: the list the preloads draw (`./page-doors.ts`), the calls (`./page-door.ts`) and the events.
import { fail } from '../../broker/errors.js'
import type { CompatTools, DoorHost } from '../../broker/transport/control-ctx.js'
import type { QuietRead } from '../../contracts/index.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { askCaller } from '../consent/ask-caller.js'
import { publishCompat } from '../registry.js'
import { CRYPTO_REQUIRES } from './builtins.js'
import type { SubsystemContext } from '../registry.js'
import { isQuietRead, isRead } from '../integrations/door-reads.js'
import { providePageDoors } from '../shell/page-doors-list.js'
import { callHost, installedCryptosOf } from './installed-cryptos.js'
import { CRYPTO_RULES_CODE } from './integration-crypto.js'
import type { DoorAlso } from './page-door-also.js'
import { createDoorEvents } from './page-door-events.js'
import { createPageDoorHost, createDoorTick } from './page-door.js'
import type { PageDoorDeps } from './page-door.js'
import { createDoorKeys } from './page-door-keys.js'
import type { DoorKeyDeps } from './page-door-keys.js'
import { createDoorBook, drawnDoor } from './page-doors.js'
import type { Connections } from './connections.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import { createWalletChain } from './wallet-chain.js'
import { createWalletNotice } from './wallet-notice.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

export interface PageDoorInstallDeps {
  readonly wallet: Pick<DoorKeyDeps, 'service' | 'triage'>
  readonly notice: WalletNotice
  readonly whyUnavailable: () => WalletUnavailable
  readonly disconnected: (origin: string, code: string, group: string) => void
  readonly settled?: () => Promise<void>
  readonly also?: DoorAlso
  readonly testNetwork?: string
  readonly pay?: PageDoorDeps['pay']
  readonly click?: PageDoorDeps['click']
}

export interface PageDoorInstall {
  readonly host: DoorHost
  readonly touched: (origin?: string) => void
}

/** Undefined where there is no registry of integrations to read doors from. */
export function installPageDoorHost (ctx: SubsystemContext, deps: PageDoorInstallDeps): PageDoorInstall | undefined {
  const { standards, integrations } = ctx
  if (standards === undefined || integrations === undefined) return undefined
  const { view, router } = standards
  const cryptos = installedCryptosOf(ctx)
  const entries = () => cryptos.effective(integrations.entries())
  const book = createDoorBook({
    userData: ctx.app.getPath('userData'),
    isPrivate: ctx.privateSession,
    entries,
    // Read when it is asked for: the install starts after the wallet does.
    carried: () => ctx.integrationInstall?.listedDeclarations ?? [],
    carriedIcons: () => ctx.integrationInstall?.listedIcon,
    icons: async (rows) => await ctx.integrationInstall?.icons.urlsFor(rows) ?? new Map()
  })
  const refresh = (): void => { book.refresh().catch((error: unknown) => { console.warn('[wallet] the names pages find coins under could not be read:', error) }) }
  refresh()
  integrations.onChange(refresh)
  providePageDoors(() => book.doors().map(drawnDoor))

  const shared = {
    doors: book.doors,
    entries,
    page: async (principal: string, args: readonly unknown[]) => await callHost(ctx, principal, CRYPTO_RULES_CODE, 'page', args, undefined)
  }
  // Read as the wallet and for no site: no node learns which page asked, and a page that asks in a loop costs one read in a few seconds.
  const numbers = new Map<string, () => Promise<number>>()
  async function quietRead (read: QuietRead): Promise<number> {
    const { code, fn } = read
    if (!isQuietRead(read, view)) throw fail('invalid', `${code}.${fn} is no read a door may name`)
    const key = `${code}.${fn}`
    const number = numbers.get(key) ?? createWalletChain({ now: Date.now, read: async (signal) => await router.callInternal(WALLET_PRINCIPAL, code, fn, [], { background: true, signal }) })
    numbers.set(key, number)
    return await number()
  }
  const events = createDoorEvents({ tick: createDoorTick(shared) })
  const host = createPageDoorHost({
    ...shared,
    strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
    provided: (code, origin) => standards.useRouter.hasProvider(code, origin),
    ...(deps.settled === undefined ? {} : { settled: deps.settled }),
    groupsOf: (code) => Object.keys(view.lookup(code)?.groups ?? {}),
    reads: (code, fn) => isRead(code, fn, view),
    quietRead,
    whyUnavailable: deps.whyUnavailable,
    notice: deps.notice,
    keys: createDoorKeys({ ...deps.wallet, keyList: (code) => CRYPTO_REQUIRES[code]?.keyList ?? [] }),
    ...(deps.pay === undefined ? {} : { pay: deps.pay }),
    ...(deps.click === undefined ? {} : { click: deps.click }),
    ...(deps.testNetwork === undefined ? {} : { testNetwork: deps.testNetwork }),
    disconnected: deps.disconnected,
    ...(deps.also === undefined ? {} : { also: deps.also }),
    events
  })
  return { host, touched: events.touched }
}

/** Why a window has no Account to answer: its runtime first, then that none is installed; never anything a page or a renderer said. */
export function whyUnavailable (ctx: Pick<SubsystemContext, 'privateSession'>): WalletUnavailable {
  return ctx.privateSession ? 'private' : 'no-account'
}

/**
 * Publishes the page doors over this window's wallet. Throws when the standards have not started. A page's events are fed by the two places a connection changes: the wallet's own
 * record of connections, and the broker's code grants (a site-info switch revokes through the broker, not through the wallet). `settled` is what a request that finds no Account
 * waits for before it says there is none.
 */
export function installPageDoors (ctx: SubsystemContext, wallet: { readonly connections: Pick<Connections, 'switchOff' | 'onChange'> }, deps: Pick<PageDoorInstallDeps, 'wallet' | 'also' | 'pay' | 'click' | 'testNetwork' | 'settled'>): Pick<PageDoorInstall, 'touched'> {
  if (ctx.standards === undefined) throw new Error('the standards have not started')
  const doors = installPageDoorHost(ctx, {
    ...deps,
    notice: createWalletNotice({
      ask: askCaller,
      openTab: (url, caller) => { ctx.openTabs?.open(url, caller?.contents?.()) }
    }),
    whyUnavailable: () => whyUnavailable(ctx),
    disconnected: (origin, code, group) => { wallet.connections.switchOff(origin, code, group) }
  })
  publishCompat(ctx, doors === undefined ? {} : { doors: doors.host })
  const touched = (origin?: string): void => { doors?.touched(origin) }
  wallet.connections.onChange(() => { touched() })
  ctx.broker?.onGrantsChanged((origin, scope) => { if (scope === 'code') touched(origin) }, 'wallet')
  return { touched }
}
