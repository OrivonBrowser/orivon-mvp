// Gives the payment sheet (`ask-payment.ts`) the running process to plan over: the payments services and the runner the payments subsystem
// started, the shell's tabs and sheets, the wallet's Account and the Web3 Score lookups. Everything is read when a payment is asked for, not
// when this runs, because the payments start after the shell does. Tied to Electron through what it is given.
import type { WebContents } from 'electron'
import { BITCOIN_CODE, ETHEREUM_CODE } from '../../payments/assets.js'
import { compatibleAccounts } from '../../wallet/triage.js'
import type { OperationScoreLookup } from '../browsing/operation-score.js'
import type { SubsystemContext } from '../registry.js'
import { holdTabForPayment, openConfirmation } from '../shell/confirm-sheet/ask-confirmation.js'
import type { ShellServices } from '../shell/shell-services.js'
import type { ShellPlaces } from '../wallet/shell-places.js'
import { walletReaders } from '../wallet/wallet-readers.js'
import { createPaymentSheet } from './ask-payment.js'
import { createLegScores } from './leg-scores.js'
import { currentPaymentRules, paymentsRunner, paymentsServices } from './payments-subsystem.js'
import type { PaymentSheet } from './pay-sheet.js'

export interface PaymentSheetSources {
  readonly ctx: Pick<SubsystemContext, 'integrations'>
  readonly shell: Pick<ShellServices, 'windows'>
  readonly places: Pick<ShellPlaces, 'places' | 'siteScore'>
  readonly operationScore: OperationScoreLookup
}

/** The label of the Account the wallet pays from, as the person named it. */
async function accountLabel (): Promise<string | undefined> {
  const readers = walletReaders()
  if (readers === undefined) return undefined
  const sources = await readers.service.sources()
  for (const code of [ETHEREUM_CODE, BITCOIN_CODE]) {
    const offer = compatibleAccounts(sources, code)[0]?.offer
    if (offer !== undefined) return offer.summary.label
  }
  return undefined
}

export function createShellPaymentSheet (sources: PaymentSheetSources): PaymentSheet {
  const { ctx, shell, places } = sources
  const scores = createLegScores({ scoreOf: sources.operationScore.scoreOf })
  return createPaymentSheet({
    plan: () => {
      const services = paymentsServices()
      return services === undefined ? undefined : { facilitators: services.facilitators, supportedAssets: services.supportedAssets, holdings: services.holdings, most: services.most, transferCost: services.transferCost, codeAt: services.codeAt, rules: currentPaymentRules, scores, now: Date.now }
    },
    runner: paymentsRunner,
    pending: () => paymentsRunner()?.pending() ?? [],
    shell: {
      findTab: (tab) => {
        const place = shell.windows.findTab(tab as WebContents)
        return place === null ? null : { window: place.window, tabId: place.tabId, sender: (tab as WebContents).id }
      },
      open: openConfirmation,
      hold: holdTabForPayment,
      stillOn: (tab, origin) => places.places.stillOnContents(tab, origin)
    },
    ownAddress: async (asset, payer, signal) => {
      const services = paymentsServices()
      if (services === undefined) return undefined
      const ports = services.portsFor(payer.origin)
      try {
        if (asset.code === ETHEREUM_CODE) return await ports.eth.address(payer, signal)
        if (asset.code === BITCOIN_CODE) return await ports.btc.address(payer, signal)
      } catch {
        return undefined
      }
      return undefined
    },
    siteScore: places.siteScore,
    facilitatorName: (facilitatorId) => ctx.integrations?.entries().find((entry) => entry.id === facilitatorId)?.name ?? facilitatorId,
    account: accountLabel
  })
}
