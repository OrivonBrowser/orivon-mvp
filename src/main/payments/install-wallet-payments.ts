// Wires the wallet's codes and the payments over them once the shell's windows and the score provider exist: the built-in
// Cryptos answer ETH_0_1, BTC_0_1 and NOSTR_0_1 over the wallet's Account, a signature only after the person confirms it on the
// asking tab, and `orivon.pay`, a link the active row of its scheme reads as a payment and `window.webln.sendPayment` all pay through
// one gate and one sheet on that tab. Called by `index.ts`. Tied to Electron through what it is given.
import { fail } from '../../broker/errors.js'
import type { WeblnHandler } from '../../broker/transport/control-ctx.js'
import { createOperationScore } from '../browsing/operation-score.js'
import type { SubsystemContext } from '../registry.js'
import { LINK_PAYMENT_CODE } from '../../integrations/dependency-graph.js'
import type { InPlaceLinks } from '../scheme-routing/in-place-links.js'
import type { ShellServices } from '../shell/shell-services.js'
import { paymentsTestNetwork } from '../verifier/test-seam.js'
import { verifierNameForget } from '../verifier/verifier-subsystem.js'
import { installWalletCodes } from '../wallet/install-wallet-codes.js'
import { shellPlaces } from '../wallet/shell-places.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import { createWeblnCompat } from './compat-webln.js'
import { createDoorPay } from './door-pay.js'
import { installPay } from './install-pay.js'
import { createShellPaymentSheet } from './install-payment-sheet.js'
import { createLinkPayer, createPaymentLinks } from './pay-link.js'
import { providePaymentsEnvironment } from './payments-subsystem.js'
import { receiptsProvableFrom } from './receipts-provable.js'

/** The caller of a link's read: the browser's own, which names no page. */
const LINK_CALLER = 'internal:browser'

/** How long the verifier host has to drop what it kept of a name whose record was changed. */
const NAME_FORGET_MS = 10_000
/** Asks the verifier host to drop its cached walk and the mount of a name's site; a host that is gone has nothing kept. */
const forgottenByTheHost = (name: string): void => { verifierNameForget(name, NAME_FORGET_MS).catch(() => undefined) }

/** Installs them, and answers what reads a link the active row of its scheme opens as a payment (the payment sheet), or undefined while the payments do not run. */
export function installWalletPayments (ctx: SubsystemContext, shell: ShellServices): InPlaceLinks {
  const wallet = walletServices()
  // `window.webln.sendPayment` pays through the same gate and sheet, which are made below.
  let weblnPayments: WeblnHandler | undefined
  let doorPayments: ReturnType<typeof createDoorPay> | undefined
  if (wallet !== undefined) installWalletCodes(ctx, { wallet, scores: shell.scoreProvider, forgetName: forgottenByTheHost, webln: async (origin, request, tools) => weblnPayments === undefined ? { ok: false, code: -32000, message: 'not supported' } : await weblnPayments(origin, request, tools), doorPay: async (origin, order, tools, by) => { if (doorPayments === undefined) throw fail('unavailable', 'this browser has no payments'); return await doorPayments(origin, order, tools, by) }, testNetwork: paymentsTestNetwork(), ...shellPlaces(shell.windows) })
  // A payment reads the receipt of its transaction from a node that proves its answers and offers test networks only while the person has them on.
  const paying = shellPlaces(shell.windows).places
  providePaymentsEnvironment({
    tabIsLive: (sender, origin) => { const contents = paying.contentsById(sender); return typeof contents === 'object' && contents !== null && paying.stillOnContents(contents, origin) },
    testNetworks: () => shell.settings.get('developer.ethTestnets'),
    receiptsProvable: () => receiptsProvableFrom(ctx.integrations?.entries() ?? [], ctx.integrationHealth)
  })
  // A page asks for a payment with orivon.pay: a click in the tab, the site's right to ask, then the payment sheet on that tab.
  const places = shellPlaces(shell.windows)
  const payRequests = installPay(ctx, shell, places.tell, createShellPaymentSheet({ ctx, shell, places, operationScore: createOperationScore({ scores: shell.scoreProvider }) }))
  doorPayments = createDoorPay(payRequests)
  weblnPayments = createWeblnCompat({ requests: payRequests, now: Date.now, network: paymentsTestNetwork() ?? 'mainnet' })
  // A link the person follows, of a scheme whose active row opens payments, is read by that row and paid through the same gate and sheet.
  return createPaymentLinks({
    pay: createLinkPayer({ requests: payRequests, now: Date.now, stillOn: places.places.stillOnContents }),
    tell: places.tell,
    read: async (entry, link) => {
      const router = ctx.standards?.router
      if (router === undefined || entry.principal === undefined) throw new Error('the standards have not started')
      return await router.callInternal(LINK_CALLER, LINK_PAYMENT_CODE, 'read', [link], { provider: entry.principal })
    },
    current: (row) => {
      const live = ctx.integrations?.entries().find((entry) => entry.id === row.id && entry.key === row.key && entry.state === 'on')
      return live === undefined || ctx.integrations?.revocationOf(live) !== undefined ? undefined : live
    },
    strike: (principal, reason) => { ctx.integrationHost?.lifetime.strike(principal, 'malformed', reason) },
    stillOn: places.places.stillOnContents,
    privateSession: ctx.privateSession
  })
}
