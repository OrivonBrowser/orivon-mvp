// The one place the wallet compatibility shims are put together and published (`ctx.compat`, `../registry-compat.ts`). A shim
// is one handler per control method, built over this window's wallet; the page-facing installer is in `src/preload/`, the mapping of
// each request in `src/wallet/compat/` (`window.ethereum`) and `src/wallet/nostr/` (`window.nostr`). Another shim adds its entry to `createCompatHost` and nothing in `registry.ts`.
import type { CompatHost, DoorHost, WeblnHandler } from '../../broker/transport/control-ctx.js'
import { askCaller } from '../consent/ask-caller.js'
import { publishCompat } from '../registry.js'
import type { SubsystemContext } from '../registry.js'
import { createBitcoinCompat } from './compat-bitcoin.js'
import type { BitcoinCompatDeps } from './compat-bitcoin.js'
import { createEthereumCompat, createEthereumEvents } from './compat-ethereum.js'
import type { EthereumCompatDeps } from './compat-ethereum.js'
import { createNostrCompat } from './compat-nostr.js'
import type { NostrCompatDeps } from './compat-nostr.js'
import type { ConnectNotes } from './connect-notes.js'
import { createCompatEvents } from './compat-events.js'
import type { CompatEvents } from './compat-events.js'
import type { Connections } from './connections.js'
import { createSiteBitcoin } from './bitcoin-site-addresses.js'
import type { SiteBitcoinDeps } from './bitcoin-site-addresses.js'
import { ETH_READ_CODE, WALLET_PRINCIPAL } from './net-reads.js'
import { createWalletChain } from './wallet-chain.js'
import { createWalletNotice } from './wallet-notice.js'
import { ONE_CRYPTO_PATH } from './one-path.js'
import { installPageDoorHost } from './page-door-install.js'
import type { PageDoorInstallDeps } from './page-door-install.js'
import type { WalletUnavailable } from './wallet-notice.js'

export interface CompatHostDeps {
  readonly ethereum: EthereumCompatDeps
  readonly nostr: NostrCompatDeps
  /** `window.webln`, answered by the payments (`../payments/compat-webln.ts`): left out, a page's `compat.webln` is `unavailable`. */
  readonly webln?: WeblnHandler | undefined
  /** Left out, the host has no Bitcoin provider and a request for one is answered `unavailable`. */
  readonly bitcoin?: BitcoinCompatDeps
  /** The page's events (`./compat-events.ts`). Left out, a page is answered every request and waits for no event. */
  readonly events?: CompatEvents | undefined
  /** The doors integrations declare (`./page-door.ts`); left out, a page's `door.*` is `unavailable`. */
  readonly doors?: DoorHost | undefined
}

/** Every shim main serves, each over the deps it is given. */
export function createCompatHost (deps: CompatHostDeps): CompatHost {
  const { events } = deps
  return {
    ethereum: createEthereumCompat({ ...deps.ethereum, ...(events === undefined ? {} : { events }) }),
    ...(events === undefined ? {} : { ethereumEvents: createEthereumEvents({ events, provided: deps.ethereum.provided, chain: deps.ethereum.chain }) }),
    ...(deps.bitcoin === undefined ? {} : { bitcoin: createBitcoinCompat(deps.bitcoin) }),
    nostr: createNostrCompat(deps.nostr),
    ...(deps.webln === undefined ? {} : { webln: deps.webln }),
    ...(deps.doors === undefined ? {} : { doors: deps.doors })
  }
}

/** Why a window has no Account to answer: its runtime first, then that none is installed; never anything a page or a renderer said. */
export function whyUnavailable (ctx: Pick<SubsystemContext, 'privateSession'>): WalletUnavailable {
  return ctx.privateSession ? 'private' : 'no-account'
}

/** What the Bitcoin provider reads of the wallet beside its connections: the addresses a site holds, and the notes its connect question carries. */
export interface BitcoinWallet {
  readonly site: SiteBitcoinDeps
  readonly notes: ConnectNotes
}

/**
 * Builds the shims over this process's standards and wallet and publishes them. Throws when the standards have not started.
 * `webln` is the payments' answer to `window.webln`, left out where there are no payments. A page's events are fed by the two places a connection changes: the wallet's own record of connections, and the broker's code
 * grants (a site-info switch revokes through the broker, not through the wallet). `settled` is what a request that finds no Account waits for before it says there is none (each shim's `settled` dep).
 */
export function installCompat (ctx: SubsystemContext, wallet: { readonly connections: Pick<Connections, 'switchOff' | 'onChange'> }, bitcoin?: BitcoinWallet, webln?: WeblnHandler, settled?: () => Promise<void>, doorDeps?: Pick<PageDoorInstallDeps, 'wallet' | 'also' | 'pay' | 'testNetwork'>): Pick<CompatEvents, 'touched'> {
  const { standards } = ctx
  if (standards === undefined) throw new Error('the standards have not started')
  const events = createCompatEvents()
  // The chain is read as the wallet and for no site: no node learns which page asked, and a page that asks in a loop costs the wallet's reads one read in a few seconds.
  const chain = createWalletChain({
    now: Date.now,
    read: async (signal) => await standards.router.callInternal(WALLET_PRINCIPAL, ETH_READ_CODE, 'chainId', [], { background: true, signal })
  })
  const notice = createWalletNotice({
    ask: askCaller,
    openTab: (url, caller) => { ctx.openTabs?.open(url, caller?.contents?.()) }
  })
  const doors = doorDeps === undefined
    ? undefined
    : installPageDoorHost(ctx, {
      ...doorDeps,
      notice,
      whyUnavailable: () => whyUnavailable(ctx),
      ...(settled === undefined ? {} : { settled }),
      disconnected: (origin, code, group) => { wallet.connections.switchOff(origin, code, group) }
    })
  if (ONE_CRYPTO_PATH) publishCompat(ctx, doors === undefined ? {} : { doors: doors.host })
  else publishCompat(ctx, createCompatHost({
    doors: doors?.host,
    webln,
    events,
    ethereum: {
      provided: (origin) => standards.useRouter.hasProvider('ETH_0_1', origin),
      ...(settled === undefined ? {} : { settled }),
      whyUnavailable: () => whyUnavailable(ctx),
      notice,
      chain,
      disconnected: (origin) => { for (const group of ['addresses', 'sign', 'series']) wallet.connections.switchOff(origin, 'ETH_0_1', group) }
    },
    nostr: {
      provided: (origin) => standards.useRouter.hasProvider('NOSTR_0_1', origin),
      ...(settled === undefined ? {} : { settled }),
      whyUnavailable: () => whyUnavailable(ctx),
      notice
    },
    ...(bitcoin === undefined
      ? {}
      : {
          bitcoin: {
            provided: (origin: string) => standards.useRouter.hasProvider('BTC_0_1', origin),
            ...(settled === undefined ? {} : { settled }),
            whyUnavailable: () => whyUnavailable(ctx),
            notice,
            site: createSiteBitcoin(bitcoin.site),
            notes: bitcoin.notes,
            disconnected: (origin: string) => { for (const group of ['addresses', 'sign']) wallet.connections.switchOff(origin, 'BTC_0_1', group) }
          }
        })
  }))
  const touched = (origin?: string): void => {
    events.touched(origin)
    doors?.touched(origin)
  }
  wallet.connections.onChange(() => { touched() })
  ctx.broker?.onGrantsChanged((origin, scope) => { if (scope === 'code') touched(origin) }, 'wallet')
  return { touched }
}
