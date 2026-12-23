// The one place the page doors are put together over this process's registry and wallet: the list the preloads draw (`./page-doors.ts`), the calls (`./page-door.ts`) and the events.
import { fail } from '../../broker/errors.js'
import type { CompatTools, DoorHost } from '../../broker/transport/control-ctx.js'
import type { QuietRead } from '../../contracts/index.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { CRYPTO_REQUIRES } from './builtins.js'
import type { SubsystemContext } from '../registry.js'
import { isQuietRead, isRead } from '../integrations/door-reads.js'
import { providePageDoors } from '../shell/page-doors-list.js'
import { callHost, installedCryptosOf } from './installed-cryptos.js'
import { CRYPTO_RULES_CODE } from './integration-crypto.js'
import type { DoorAlso } from './page-door-also.js'
import { createDoorEvents } from './page-door-events.js'
import { createPageDoorHost, createDoorTick } from './page-door.js'
import { createDoorKeys } from './page-door-keys.js'
import type { DoorKeyDeps } from './page-door-keys.js'
import { createDoorBook, drawnDoor } from './page-doors.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import { createWalletChain } from './wallet-chain.js'
import type { WalletNotice, WalletUnavailable } from './wallet-notice.js'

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
    ...(deps.testNetwork === undefined ? {} : { testNetwork: deps.testNetwork }),
    disconnected: deps.disconnected,
    ...(deps.also === undefined ? {} : { also: deps.also }),
    events
  })
  return { host, touched: events.touched }
}
