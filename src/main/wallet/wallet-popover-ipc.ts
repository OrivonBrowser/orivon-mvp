// The wallet popover's own command channel: its view, a copy of an address, the account and network it shows, and the buttons that
// lead into the wallet page. Every handler sits on the popover's own webContents, so it goes when the popover does, and answers
// only that popover's top frame, by identity and by the address it was created at. A command names rows, never values: the
// address a copy puts on the clipboard is the one main built into the view it last sent, and an account or a network is accepted
// only when that view listed it.
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { WALLET_POPOVER_CHANGED_CHANNEL, WALLET_POPOVER_COMMAND_CHANNEL } from '../channels.js'
import type { Built, Selection, WalletSummary } from './wallet-summary.js'
import { isNetwork, parseRef, refOf } from './wallet-summary.js'
import { FAILED_MS } from './balances.js'
import type { PopoverChain, PopoverView, SeriesView, WalletTarget } from './wallet-popover-view.js'
import type { PaymentsFeedDoor } from './payments-feed.js'
import { createDismissArm } from './dismiss-arm.js'

export type WalletPopoverCommand =
  | { type: 'summary' }
  /** Copies the address of one row of the view last sent. */
  | { type: 'copyAddress', account: string, chain: PopoverChain }
  /** The wallet page, the backup of the account shown, or the import of a recovery phrase. */
  | { type: 'openWallet', to: WalletTarget }
  /** The Ethereum node row, when the node is off: Settings, where it is switched on. No argument. */
  | { type: 'openSettings' }
  | { type: 'switchAccount', account: string }
  | { type: 'setNetwork', network: string }
  | { type: 'contentHeight', height: number }
  /** The payments in progress, the series of transactions sites are sending, and back to the wallet. */
  | { type: 'payments' }
  | { type: 'series' }
  | { type: 'back' }
  /** The Stop of one series of the view last sent, named by the id that view gave it. */
  | { type: 'stopSeries', series: string }
  /** A button of one payment of the view last sent, named by the id that view gave it. */
  | { type: 'askAgain', payment: string }
  | { type: 'dismiss', payment: string }
  | { type: 'letGo', payment: string }
  /** One press of the button that sets aside a file this version does not read: main does it on the second, soon after the first. */
  | { type: 'setAside', payment: string }
  /** The first of the two presses of a Dismiss that carries a risk: main arms the item, and honours `dismiss` for it only some time after and not too long after. */
  | { type: 'armDismiss', payment: string }
  | { type: 'close' }

/** How soon after the first press of a set-aside the second counts, and how long the first stands. */
const SET_ASIDE_GUARD_MS = 500
const SET_ASIDE_WINDOW_MS = 10_000

const CHAINS: readonly unknown[] = ['ethereum', 'bitcoin', 'nostr']
const TARGETS: readonly unknown[] = ['wallet', 'backup', 'import', 'send']

/** What main does for the popover; each is the window's own, never something the page names. */
export interface WalletPopoverActions {
  readonly summary: Pick<WalletSummary, 'addressOf' | 'build'>
  readonly payments: Pick<PaymentsFeedDoor, 'view' | 'askAgain' | 'dismiss' | 'letGo' | 'setAside' | 'onChange'>
  /** The series sites asked to send and the person confirmed: the rows, the person's Stop of one, and a call to `listener` when one starts, moves or ends. Returns the removal. */
  readonly series: {
    readonly view: () => SeriesView
    readonly stop: (id: string) => boolean
    readonly onChange: (listener: () => void) => () => void
  }
  /** Calls `listener` when a balance lands. Returns the removal. */
  readonly onBalances: (listener: () => void) => () => void
  readonly copy: (text: string) => void
  /** Closes the popover and opens `address`, an address of the shell's own pages. */
  readonly openPage: (address: string) => void
  readonly openSettings: () => void
  readonly close: () => void
}

/** Identity alone is not enough: a `senderFrame` can survive a navigation, so the committed URL is checked too, as networks-ipc.ts does. */
function isFromWalletPopover (event: IpcMainInvokeEvent, panel: WebContents, panelUrl: string): boolean {
  return event.senderFrame !== null && event.senderFrame === panel.mainFrame && event.senderFrame.url === panelUrl
}

export function registerWalletPopoverIpc (panel: WebContents, panelUrl: string, actions: WalletPopoverActions, onContentHeight: (height: number) => void, now: () => number = Date.now): () => void {
  let selection: Selection = {}
  let last: Built | undefined
  let generation = 0

  let page: 'wallet' | 'payments' | 'series' = 'wallet'
  /** The row whose set-aside button was pressed once, and when. The second press that does it is main's to count, so a page cannot do it with one message. */
  let armed: { readonly id: string, readonly at: number } | undefined
  const armedNow = (): string | undefined => armed !== undefined && now() - armed.at <= SET_ASIDE_WINDOW_MS ? armed.id : undefined
  const arms = createDismissArm(now)
  let expiry: ReturnType<typeof setTimeout> | undefined
  const paymentsView = (): PopoverView => {
    const view = arms.mark(actions.payments.view())
    const first = armedNow()
    return { state: 'payments', payments: first === undefined ? view : { ...view, items: view.items.map((item) => item.id === first ? { ...item, armed: true as const } : item) } }
  }
  const seriesPage = (): PopoverView => ({ state: 'series', series: actions.series.view() })
  /** The line that leads to the series: how many are kept and how many are not over. */
  function seriesLine (): { readonly count: number, readonly active: number } | undefined {
    const { items, hidden, active } = actions.series.view()
    return items.length + hidden > 0 ? { count: items.length + hidden, active } : undefined
  }
  /** What the wallet page last drew of that line, so that a step moving, which changes neither number, does not draw it again. */
  let drawnLine: string | undefined
  /** The wallet's view with the lines that lead to the payments and to the series, when there are any to show. */
  function walletView (view: PopoverView): PopoverView {
    if (view.state !== 'ready') return view
    const count = actions.payments.view().items.length
    const series = seriesLine()
    drawnLine = JSON.stringify(series)
    if (count === 0 && series === undefined) return view
    return { ...view, ...(count > 0 ? { payments: { count } } : {}), ...(series === undefined ? {} : { series }) }
  }
  const walletBuilt = (built: Built | undefined): PopoverView | undefined => built === undefined ? undefined : walletView(built.view)
  const shownView = (built: Built): PopoverView => page === 'payments' ? paymentsView() : page === 'series' ? seriesPage() : walletView(built.view)

  let retry: ReturnType<typeof setTimeout> | undefined
  let closed = false
  const waiting = (built: Built): boolean => built.view.state === 'ready' && built.view.rows.some((row) => row.balance?.state === 'loading')

  /** A row that still waits is read again once the failed answer has aged out, which `FAILED_MS` bounds: no command can shorten it. */
  function again (built: Built): void {
    clearTimeout(retry)
    retry = undefined
    if (closed || !waiting(built)) return
    retry = setTimeout(() => {
      retry = undefined
      refresh(true)
    }, FAILED_MS)
    retry.unref?.()
  }

  function refresh (reads: boolean): void {
    rebuild(reads)
      .then((built) => { if (built !== undefined && !panel.isDestroyed()) panel.send(WALLET_POPOVER_CHANGED_CHANNEL, shownView(built) satisfies PopoverView) })
      .catch((error: unknown) => { console.error('[wallet] the popover could not be updated:', error) })
  }

  async function rebuild (reads: boolean): Promise<Built | undefined> {
    const turn = ++generation
    try {
      const built = await actions.summary.build(selection, reads)
      if (turn !== generation) return last
      last = built
      again(built)
      return built
    } catch (error) {
      console.warn(`[wallet] the popover could not be built: ${String(error)}`)
      return undefined
    }
  }

  let pushing = false
  const stopListening = actions.onBalances(() => {
    if (pushing) return
    pushing = true
    setImmediate(() => {
      pushing = false
      // A wallet that has finished starting is read for the first time; anything else only redraws what landed.
      refresh(last?.view.state === 'setting-up')
    })
  })

  /** The page is drawn again once the first arm of a Dismiss or of a set-aside times out, so that it shows the button as it is and not as it was. */
  function watchExpiry (): void {
    clearTimeout(expiry)
    expiry = undefined
    const lapse = armed === undefined ? undefined : armed.at + SET_ASIDE_WINDOW_MS
    const dismissal = arms.nextExpiry()
    const due = lapse === undefined || (dismissal !== undefined && dismissal < lapse) ? dismissal : lapse
    if (closed || due === undefined) return
    expiry = setTimeout(() => {
      expiry = undefined
      if (closed) return
      if (armedNow() === undefined) armed = undefined
      if (page === 'payments' && !panel.isDestroyed()) panel.send(WALLET_POPOVER_CHANGED_CHANNEL, paymentsView())
      else arms.sync(actions.payments.view().items)
      watchExpiry()
    }, Math.max(due - now(), 0) + 1)
    expiry.unref?.()
  }

  const stopPayments = actions.payments.onChange(() => {
    if (closed) return
    arms.sync(actions.payments.view().items)
    if (page === 'payments') { if (!panel.isDestroyed()) panel.send(WALLET_POPOVER_CHANGED_CHANNEL, paymentsView()) } else refresh(false)
  })

  const stopSeriesListening = actions.series.onChange(() => {
    if (closed) return
    if (page === 'series') { if (!panel.isDestroyed()) panel.send(WALLET_POPOVER_CHANGED_CHANNEL, seriesPage()) } else if (page === 'wallet' && JSON.stringify(seriesLine()) !== drawnLine) refresh(false)
  })

  /** The Stop of a series is honoured only for a series the view offers it for now; the record then checks the id again and stops it for the person. */
  function stopSeries (id: unknown): void {
    if (typeof id !== 'string') return
    if (actions.series.view().items.find((item) => item.id === id)?.actions.includes('stop') !== true) return
    actions.series.stop(id)
  }

  /**
   * A button of a payment is honoured only for the payment and the action the view offers now. A Dismiss that carries a risk is honoured only for an item armed by `armDismiss`
   * at least `DISMISS_GAP_MS` ago and less than `DISMISS_ARM_MS` ago, and unchanged since: a press that comes too soon starts the pair over, and one with no arm does nothing.
   */
  function paymentAction (id: unknown, action: 'ask-again' | 'dismiss' | 'let-go' | 'arm-dismiss'): boolean {
    if (typeof id !== 'string') return false
    const item = actions.payments.view().items.find((candidate) => candidate.id === id)
    if (item === undefined) return false
    if (action === 'arm-dismiss') return arms.arm(item)
    if (!item.actions.includes(action)) return false
    if (action === 'ask-again') return actions.payments.askAgain(id)
    if (action === 'let-go') return actions.payments.letGo(id)
    return arms.press(item) === 'dismiss' && actions.payments.dismiss(id)
  }

  /** The set-aside button of a row the view offered: the first press arms it, and a second after a short guard and within the window does it. */
  function setAsidePress (id: unknown): void {
    if (typeof id !== 'string' || actions.payments.view().items.find((item) => item.id === id)?.actions.includes('set-aside') !== true) return
    const at = now()
    if (armed?.id === id && at - armed.at >= SET_ASIDE_GUARD_MS && at - armed.at <= SET_ASIDE_WINDOW_MS) {
      armed = undefined
      actions.payments.setAside(id)
      return
    }
    if (armed?.id === id && at - armed.at < SET_ASIDE_GUARD_MS) return
    armed = { id, at }
  }

  panel.ipc.handle(WALLET_POPOVER_COMMAND_CHANNEL, async (event: IpcMainInvokeEvent, command: WalletPopoverCommand): Promise<PopoverView | boolean | undefined> => {
    if (!isFromWalletPopover(event, panel, panelUrl)) return undefined
    // The first press of a set-aside counts for the second only while the person does nothing else; the height the page reports after each draw is not something they do.
    if (command.type !== 'setAside' && command.type !== 'contentHeight') armed = undefined
    switch (command.type) {
      case 'summary': {
        const built = await rebuild(true)
        return built === undefined ? undefined : shownView(built)
      }
      case 'payments':
        page = 'payments'
        return paymentsView()
      case 'series':
        page = 'series'
        return seriesPage()
      case 'stopSeries':
        stopSeries(command.series)
        return seriesPage()
      case 'back': {
        page = 'wallet'
        const built = await rebuild(true)
        return built === undefined ? undefined : shownView(built)
      }
      case 'setAside':
        setAsidePress(command.payment)
        watchExpiry()
        return paymentsView()
      case 'askAgain':
      case 'dismiss':
      case 'letGo':
      case 'armDismiss':
        paymentAction(command.payment, command.type === 'askAgain' ? 'ask-again' : command.type === 'dismiss' ? 'dismiss' : command.type === 'letGo' ? 'let-go' : 'arm-dismiss')
        watchExpiry()
        return paymentsView()
      case 'copyAddress': {
        const shown = last?.shown
        const ref = parseRef(command.account)
        if (shown === undefined || ref === undefined || refOf(ref) !== refOf(shown.account) || !CHAINS.includes(command.chain)) return false
        const address = shown.addresses[command.chain]
        if (address === undefined) return false
        actions.copy(address)
        return true
      }
      case 'openWallet':
        if (TARGETS.includes(command.to)) setImmediate(() => { actions.openPage(actions.summary.addressOf(command.to, last?.shown)) })
        return undefined
      case 'openSettings':
        setImmediate(actions.openSettings)
        return undefined
      case 'switchAccount': {
        if (typeof command.account !== 'string' || last?.shown?.accounts.includes(command.account) !== true) return undefined
        selection = { ...selection, account: command.account }
        page = 'wallet'
        return walletBuilt(await rebuild(true))
      }
      case 'setNetwork': {
        if (!isNetwork(command.network) || last?.shown?.networks.includes(command.network) !== true) return undefined
        selection = { ...selection, network: command.network }
        page = 'wallet'
        return walletBuilt(await rebuild(true))
      }
      case 'contentHeight':
        if (Number.isFinite(command.height)) onContentHeight(command.height)
        return undefined
      case 'close':
        // After the reply: closing destroys this webContents, which would drop an invoke still waiting.
        setImmediate(actions.close)
        return undefined
    }
    return undefined
  })
  return () => { closed = true; clearTimeout(retry); clearTimeout(expiry); stopListening(); stopPayments(); stopSeriesListening(); generation += 1 }
}
