// The one place the wallet compatibility shims are put together and published (`ctx.compat`, `../registry-compat.ts`). A shim
// is one handler per control method, built over this window's wallet; the page-facing installer is in `src/preload/`, the mapping of
// each request in `src/wallet/compat/` (`window.ethereum`) and `src/nostr/` (`window.nostr`). Another shim adds its entry to `createCompatHost` and nothing in `registry.ts`.
import type { CompatHost } from '../../broker/transport/control-ctx.js'
import { askCaller } from '../consent/ask-caller.js'
import { publishCompat } from '../registry.js'
import type { SubsystemContext } from '../registry.js'
import { createEthereumCompat } from './compat-ethereum.js'
import type { EthereumCompatDeps } from './compat-ethereum.js'
import { createNostrCompat } from './compat-nostr.js'
import type { NostrCompatDeps } from './compat-nostr.js'
import type { Connections } from './connections.js'
import { NO_KEYRING_WORDS, walletHealth } from './wallet-health.js'
import { createWalletNotice } from './wallet-notice.js'
import type { WalletUnavailable } from './wallet-notice.js'

export interface CompatHostDeps {
  readonly ethereum: EthereumCompatDeps
  readonly nostr: NostrCompatDeps
}

/** Every shim main serves, each over the deps it is given. */
export function createCompatHost (deps: CompatHostDeps): CompatHost {
  return { ethereum: createEthereumCompat(deps.ethereum), nostr: createNostrCompat(deps.nostr) }
}

/** Why a window has no Account to answer: its runtime first, then the wallet's own state; never anything a page or a renderer said. */
export function whyUnavailable (ctx: Pick<SubsystemContext, 'privateSession'>, health: Pick<typeof walletHealth, 'account'> = walletHealth): WalletUnavailable {
  if (ctx.privateSession) return 'private'
  const account = health.account()
  return account.status === 'needs-setup' && account.reason === NO_KEYRING_WORDS ? 'needs-keyring' : 'no-account'
}

/** Builds the shims over this process's standards and wallet and publishes them. Throws when the standards have not started. */
export function installCompat (ctx: SubsystemContext, wallet: { readonly connections: Pick<Connections, 'switchOff'> }): void {
  const { standards } = ctx
  if (standards === undefined) throw new Error('the standards have not started')
  const notice = createWalletNotice({
    ask: askCaller,
    openTab: (url, caller) => { ctx.openTabs?.open(url, caller?.contents?.()) }
  })
  publishCompat(ctx, createCompatHost({
    ethereum: {
      provided: (origin) => standards.useRouter.hasProvider('ETH_0_1', origin),
      whyUnavailable: () => whyUnavailable(ctx),
      notice,
      disconnected: (origin) => { for (const group of ['addresses', 'sign']) wallet.connections.switchOff(origin, 'ETH_0_1', group) }
    },
    nostr: {
      provided: (origin) => standards.useRouter.hasProvider('NOSTR_0_1', origin),
      whyUnavailable: () => whyUnavailable(ctx),
      notice
    }
  }))
}
