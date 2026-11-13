import type { PopoverView } from '../../main/wallet/wallet-popover-view.js'
import { closeOnEscape } from '../pages/shared/escape-closes.js'
import { viewNodes } from './view.js'

// The wallet popover's whole job: ask for the view once, draw it, draw again whenever main pushes (a balance landed), and send
// a press to main by the row it names. It is built fresh on every open (src/main/wallet/wallet-popover.ts), so nothing here
// outlives one open, and the reads it causes start with the first ask below.

interface OrivonWallet {
  summary: () => Promise<PopoverView | null>
  onChange: (listener: (view: PopoverView) => void) => void
  copyAddress: (account: string, chain: 'ethereum' | 'bitcoin' | 'nostr') => Promise<boolean>
  switchAccount: (account: string) => Promise<PopoverView | null>
  setNetwork: (network: string) => Promise<PopoverView | null>
  openWallet: (to: 'wallet' | 'backup' | 'import') => void
  openSettings: () => void
  payments: () => Promise<PopoverView | null>
  series: () => Promise<PopoverView | null>
  stopSeries: (series: string) => Promise<PopoverView | null>
  back: () => Promise<PopoverView | null>
  askAgain: (payment: string) => Promise<PopoverView | null>
  dismiss: (payment: string) => Promise<PopoverView | null>
  letGo: (payment: string) => Promise<PopoverView | null>
  setAside: (payment: string) => Promise<PopoverView | null>
  armDismiss: (payment: string) => Promise<PopoverView | null>
  close: () => void
  reportHeight: (height: number) => void
}

declare global {
  interface Window {
    orivonWallet?: OrivonWallet
  }
}

function must<T> (value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

const wallet = must(window.orivonWallet, 'orivonWallet not exposed -- preload did not run')
const page = must(document.querySelector<HTMLElement>('#page'), '#page missing')

closeOnEscape(document, () => { wallet.close() })

/**
 * Measured from where the content ends, not from any element's own height: `.page` fills the popover, so its own height can grow but never shrink. It is measured at its natural height, where it has nothing to scroll: cut short by the popover it keeps a scroll bar that narrows its text, so a warning wraps onto a line the popover no longer needs once it is as tall as the page, and the blocks a focus scrolled past lie above the viewport. The scroll offset goes back after, for a page taller than the room it is given.
 */
function reportContentHeight (): void {
  const scrolled = page.scrollTop
  page.style.height = 'auto'
  let bottom = 0
  for (const child of page.children) bottom = Math.max(bottom, child.getBoundingClientRect().bottom)
  const padding = parseFloat(getComputedStyle(page).paddingBottom)
  page.style.height = ''
  page.scrollTop = scrolled
  wallet.reportHeight(Math.ceil(bottom + padding))
}

// A page that kept its scroll bar while the popover was too short keeps it at the new height, as long as the narrower text still overflows: measuring again, from a page that has none, is what lets it go.
new ResizeObserver(() => { if (page.childElementCount > 0) reportContentHeight() }).observe(page)

function show (view: PopoverView): void {
  const kept = document.activeElement instanceof HTMLElement ? document.activeElement.dataset['key'] : undefined
  page.replaceChildren(...viewNodes(view, {
    copy: (account, chain) => {
      void wallet.copyAddress(account, chain).then((done) => {
        const pressed = page.querySelector<HTMLElement>(`[data-key="copy-${chain}"]`)
        if (done && pressed !== null) pressed.textContent = 'Copied'
      })
    },
    switchAccount: (account) => { void wallet.switchAccount(account).then(showIf) },
    setNetwork: (network) => { void wallet.setNetwork(network).then(showIf) },
    openWallet: (to) => { wallet.openWallet(to) },
    openSettings: () => { wallet.openSettings() },
    openPayments: () => { void wallet.payments().then(showIf) },
    openSeries: () => { void wallet.series().then(showIf) },
    stopSeries: (series) => { void wallet.stopSeries(series).then(showIf) },
    backToWallet: () => { void wallet.back().then(showIf) },
    askAgain: (payment) => { void wallet.askAgain(payment).then(showIf) },
    dismiss: (payment) => { void wallet.dismiss(payment).then(showIf) },
    letGo: (payment) => { void wallet.letGo(payment).then(showIf) },
    setAside: (payment) => { void wallet.setAside(payment).then(showIf) },
    armDismiss: (payment) => { void wallet.armDismiss(payment).then(showIf) }
  }))
  if (kept !== undefined) page.querySelector<HTMLElement>(`[data-key="${CSS.escape(kept)}"]`)?.focus()
  reportContentHeight()
}

function showIf (view: PopoverView | null): void {
  if (view !== null) show(view)
}

wallet.onChange(show)
void wallet.summary().then(showIf)
