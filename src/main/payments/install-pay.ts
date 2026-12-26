// Wires `orivon.pay` to the running shell once it exists: the tabs come from the window registry, the person's own input from the
// pop-up blocker's record of what the browser saw, whether an unprotected mount served the page from the trust its window reads, the commit of
// another document in the tab from its WebContents, the notice from the question panel. Publishes the host the control channel reads (`ctx.payHost`). The payment sheet is given to it by whatever
// draws one; until one is, the person is told there is none.
// Tied to Electron through what it is given.
import { onDocumentReplaced } from '../../broker/transport/page-leaving.js'
import { randomBytes } from 'node:crypto'
import type { WebContents } from 'electron'
import type { SubsystemContext } from '../registry.js'
import { publishPayHost } from '../registry-pay.js'
import type { ShellServices } from '../shell/shell-services.js'
import { sitePopups } from '../site-settings/site-popups.js'
import type { ShellPlaces } from '../wallet/shell-places.js'
import { provideOwnSends } from '../wallet/send-door.js'
import { showsWalletPage } from '../wallet/shows-wallet-page.js'
import type { PaymentPorts } from './executors/ports.js'
import { chainReadOf, createOwnSends } from './own-send.js'
import { createPayRequests } from './pay-request.js'
import type { PayRequests } from './pay-request.js'
import type { PayeeJudge } from '../../payments/types.js'
import { payeeOf, paymentsServices } from './payments-subsystem.js'
import type { PaymentSheet } from './pay-sheet.js'

const NOTICE_TITLE = 'Payment'
const NOTHING = (): void => {}

export function installPay (ctx: SubsystemContext, shell: Pick<ShellServices, 'windows'>, tell: ShellPlaces['tell'], sheet?: PaymentSheet, payee: (origin: string) => PayeeJudge = payeeOf): PayRequests {
  const requests = createPayRequests({
    isTab: (sender) => shell.windows.findTab(sender as WebContents) !== null,
    showsWallet: (tab) => showsWalletPage((tab as WebContents)),
    personInput: (tab) => sitePopups.personInput(tab as WebContents),
    holdInput: (tab) => sitePopups.holdInput(tab as WebContents),
    // A main frame's commit of another document (a reload or an error page too), never a hash change or `pushState`.
    watchDocument: (tab, onChange) => {
      const contents = tab as WebContents
      const unwatch = onDocumentReplaced(contents, onChange)
      contents.on('destroyed', onChange)
      return () => {
        if (contents.isDestroyed()) return
        unwatch()
        contents.removeListener('destroyed', onChange)
      }
    },
    // A tab that cannot be found, or a window that cannot say, is no proof that the files were checked.
    servedUnprotected: async (tab, origin) => {
      const owner = shell.windows.findTab(tab as WebContents)?.window
      return owner?.servedUnprotected === undefined ? true : await owner.servedUnprotected(origin, (tab as WebContents).id)
    },
    sheet,
    notify: async (tab, origin, words) => { await tell(tab, origin, { title: NOTICE_TITLE, message: words }) },
    // The switch of a standard is a row of the registry of integrations, so a change of any row is the moment to read it again.
    watchSwitches: (onChange) => ctx.integrations?.onChange(onChange) ?? NOTHING,
    privateSession: ctx.privateSession,
    payee,
    now: Date.now,
    randomId: () => `pay_${randomBytes(16).toString('hex')}`
  })
  publishPayHost(ctx, requests)
  // The wallet page's send form starts its payments through this door, in a normal window only: a private window's wallet page asks for none.
  if (!ctx.privateSession) {
    // The payments' ports exist once their subsystem started, which is after this runs: a read before then fails, and the form offers Bitcoin alone.
    const ports = (origin: string): PaymentPorts => {
      const services = paymentsServices()
      if (services === undefined) throw new Error('the payments have not started')
      return services.portsFor(origin)
    }
    provideOwnSends(createOwnSends({ requests, payee, now: Date.now, stillOn: (tab) => showsWalletPage(tab as WebContents), ethereumChain: chainReadOf(ports) }))
  }
  return requests
}
