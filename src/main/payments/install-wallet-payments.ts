// Wires the wallet's codes and the payments over them once the shell's windows and the score provider exist: the built-in
// Cryptos answer ETH_0_1, BTC_0_1 and NOSTR_0_1 over the wallet's Account, a signature only after the person confirms it on the
// asking tab, and `orivon.pay`, a `bitcoin:` link and `window.webln.sendPayment` all pay through one gate and one sheet on that
// tab. Called by `index.ts`. Tied to Electron through what it is given.
import type { WeblnHandler } from '../../broker/transport/control-ctx.js'
import { createOperationScore } from '../browsing/operation-score.js'
import type { SubsystemContext } from '../registry.js'
import type { BuiltinLinkHandler } from '../scheme-routing/builtin-handlers.js'
import type { ShellServices } from '../shell/shell-services.js'
import { paymentsTestNetwork } from '../verifier/test-seam.js'
import { lightClientSwitchedOff, verifierNameForget } from '../verifier/verifier-subsystem.js'
import type { LinkPayer } from '../wallet/bitcoin-link-plan.js'
import { installWalletCodes } from '../wallet/install-wallet-codes.js'
import { shellPlaces } from '../wallet/shell-places.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import { createWeblnCompat } from './compat-webln.js'
import { installPay } from './install-pay.js'
import { createShellPaymentSheet } from './install-payment-sheet.js'
import { createLinkPayer } from './pay-link.js'
import { providePaymentsEnvironment } from './payments-subsystem.js'

/** How long the verifier host has to drop what it kept of a name whose record was changed. */
const NAME_FORGET_MS = 10_000
/** Asks the verifier host to drop its cached walk and the mount of a name's site; a host that is gone has nothing kept. */
const forgottenByTheHost = (name: string): void => { verifierNameForget(name, NAME_FORGET_MS).catch(() => undefined) }

/** Installs them, and answers what opens a `bitcoin:` link (the payment sheet), or undefined while the wallet does not run. */
export function installWalletPayments (ctx: SubsystemContext, shell: ShellServices): BuiltinLinkHandler | undefined {
  const wallet = walletServices()
  // A bitcoin: link opens the payment sheet, which is made below with the payments gate it needs.
  let payLink: LinkPayer | undefined
  // `window.webln.sendPayment` pays through the same gate and sheet, which are made below.
  let weblnPayments: WeblnHandler | undefined
  const walletInstall = wallet === undefined ? undefined : installWalletCodes(ctx, { wallet, scores: shell.scoreProvider, payLink: async (from, request) => payLink === undefined ? { kind: 'refused', why: 'failed' } : await payLink(from, request), webln: async (origin, request, tools) => weblnPayments === undefined ? { ok: false, code: -32000, message: 'not supported' } : await weblnPayments(origin, request, tools), forgetName: forgottenByTheHost, ...shellPlaces(shell.windows) })
  // A payment reads the receipt of its transaction from a node that proves its answers and offers test networks only while the person has them on.
  const paying = shellPlaces(shell.windows).places
  providePaymentsEnvironment({
    tabIsLive: (sender, origin) => { const contents = paying.contentsById(sender); return typeof contents === 'object' && contents !== null && paying.stillOnContents(contents, origin) },
    testNetworks: () => shell.settings.get('developer.ethTestnets'),
    receiptsProvable: () => !lightClientSwitchedOff()
  })
  // A page asks for a payment with orivon.pay: a click in the tab, the site's right to ask, then the payment sheet on that tab.
  const places = shellPlaces(shell.windows)
  const payRequests = installPay(ctx, shell, places.tell, createShellPaymentSheet({ ctx, shell, places, operationScore: createOperationScore({ scores: shell.scoreProvider }) }))
  payLink = createLinkPayer({ requests: payRequests, now: Date.now, stillOn: places.places.stillOnContents })
  weblnPayments = createWeblnCompat({ requests: payRequests, now: Date.now, network: paymentsTestNetwork() ?? 'mainnet' })
  return walletInstall?.bitcoinLinks
}
