// The one place the page doors are put together over this process's registry and wallet: the list the preloads draw (`./page-doors.ts`), the calls (`./page-door.ts`) and the events.
import type { CompatTools, DoorHost } from '../../broker/transport/control-ctx.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { askCaller } from '../consent/ask-caller.js'
import { publishCompat } from '../registry.js'
import { CRYPTO_REQUIRES } from './builtins.js'
import type { SubsystemContext } from '../registry.js'
import { providePageDoors } from '../shell/page-doors-arg.js'
import { callHost, installedCryptosOf } from './installed-cryptos.js'
import { CRYPTO_RULES_CODE } from './integration-crypto.js'
import type { DoorAlso } from './page-door-also.js'
import { createDoorEvents } from './page-door-events.js'
import { createPageDoorHost, createDoorTick } from './page-door.js'
import { createDoorKeys } from './page-door-keys.js'
import type { DoorKeyDeps } from './page-door-keys.js'
import { createDoorBook } from './page-doors.js'
import type { Connections } from './connections.js'
import { createWalletNotice } from './wallet-notice.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

/** A plain coin, for a door whose Crypto declares no picture or one that may not be drawn: a page that lists providers is always given a picture (EIP-6963). */
const PLAIN_ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA5NiA5NiI+PGNpcmNsZSBjeD0iNDgiIGN5PSI0OCIgcj0iNDAiIGZpbGw9IiM4YThmOTgiLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSIyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmIiBzdHJva2Utd2lkdGg9IjQiLz48L3N2Zz4='

export interface PageDoorInstallDeps {
  readonly wallet: Pick<DoorKeyDeps, 'service' | 'triage'>
  readonly notice: WalletNotice
  readonly whyUnavailable: () => WalletUnavailable
  readonly disconnected: (origin: string, code: string, group: string) => void
  readonly settled?: () => Promise<void>
  readonly also?: DoorAlso
  readonly testNetwork?: string
  readonly pay?: (origin: string, order: PlainValue, tools: CompatTools) => Promise<PlainValue>
}

export interface PageDoorInstall {
  readonly host: DoorHost
  readonly touched: (origin?: string) => void
}

/** Undefined where there is no registry of integrations to read doors from. */
export function installPageDoorHost (ctx: SubsystemContext, deps: PageDoorInstallDeps): PageDoorInstall | undefined {
  const { standards, integrations } = ctx
  if (standards === undefined || integrations === undefined) return undefined
  const cryptos = installedCryptosOf(ctx)
  const entries = () => cryptos.effective(integrations.entries())
  const book = createDoorBook({
    userData: ctx.app.getPath('userData'),
    isPrivate: ctx.privateSession,
    entries,
    // Read when it is asked for: the install starts after the wallet does.
    carried: () => ctx.integrationInstall?.listedDeclarations ?? [],
    icons: async (rows) => await ctx.integrationInstall?.icons.urlsFor(rows) ?? new Map()
  })
  const refresh = (): void => { book.refresh().catch((error: unknown) => { console.warn('[wallet] the names pages find coins under could not be read:', error) }) }
  refresh()
  integrations.onChange(refresh)
  providePageDoors(() => book.doors().map(({ door: { asks: _asks, accountless: _accountless, declined, absent, ...door }, icon }) => ({ ...door, icon: icon === '' ? PLAIN_ICON : icon, declined: { code: declined.code }, absent: { code: absent.code } })))

  const shared = {
    doors: book.doors,
    entries,
    page: async (principal: string, args: readonly unknown[]) => await callHost(ctx, principal, CRYPTO_RULES_CODE, 'page', args, undefined)
  }
  const events = createDoorEvents({ tick: createDoorTick(shared) })
  const host = createPageDoorHost({
    ...shared,
    strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
    provided: (code, origin) => standards.useRouter.hasProvider(code, origin),
    ...(deps.settled === undefined ? {} : { settled: deps.settled }),
    groupsOf: (code) => Object.keys(standards.view.lookup(code)?.groups ?? {}),
    whyUnavailable: deps.whyUnavailable,
    notice: deps.notice,
    keys: createDoorKeys({ ...deps.wallet, keyList: (code) => CRYPTO_REQUIRES[code]?.keyList ?? [] }),
    ...(deps.pay === undefined ? {} : { pay: deps.pay }),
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
export function installPageDoors (ctx: SubsystemContext, wallet: { readonly connections: Pick<Connections, 'switchOff' | 'onChange'> }, deps: Pick<PageDoorInstallDeps, 'wallet' | 'also' | 'pay' | 'testNetwork' | 'settled'>): Pick<PageDoorInstall, 'touched'> {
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
