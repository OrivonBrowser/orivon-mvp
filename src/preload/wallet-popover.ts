import { contextBridge, ipcRenderer } from 'electron'
import { WALLET_POPOVER_CHANGED_CHANNEL, WALLET_POPOVER_COMMAND_CHANNEL } from '../main/channels.js'
import type { WalletPopoverCommand } from '../main/wallet/wallet-popover-ipc.js'
import type { PopoverChain, PopoverView, WalletTarget } from '../main/wallet/wallet-popover-view.js'

// Loaded ONLY by the wallet popover's own WebContentsView (src/main/wallet/wallet-popover.ts). The popover never navigates
// anywhere else, but the check below still runs before anything privileged is exposed, so this is not the one preload that trusts
// webPreferences.additionalArguments without checking location.href against it. src/main/wallet/wallet-popover-ipc.ts re-verifies the
// sender from the main side on every call; neither layer trusts the other.
const URL_PREFIX = '--orivon-wallet-popover-url='
const expectedUrl = process.argv.find((arg) => arg.startsWith(URL_PREFIX))?.slice(URL_PREFIX.length)

const STATES: readonly unknown[] = ['private', 'setting-up', 'needs-setup', 'no-account', 'ready', 'payments', 'series']

function isView (value: unknown): value is PopoverView {
  return typeof value === 'object' && value !== null && STATES.includes((value as { state?: unknown }).state)
}

const send = async (command: WalletPopoverCommand): Promise<unknown> => await ipcRenderer.invoke(WALLET_POPOVER_COMMAND_CHANNEL, command)

if (expectedUrl !== undefined && location.href === expectedUrl) {
  contextBridge.exposeInMainWorld('orivonWallet', {
    /** The popover's view as it is now; null when main did not answer with one. Asking for it is what starts the balance reads. */
    summary: async (): Promise<PopoverView | null> => {
      const view = await send({ type: 'summary' })
      return isView(view) ? view : null
    },
    /** Pushed by main when a balance lands, while the popover is open. */
    onChange: (listener: (view: PopoverView) => void): void => {
      ipcRenderer.on(WALLET_POPOVER_CHANGED_CHANNEL, (_event, view: unknown) => { if (isView(view)) listener(view) })
    },
    /** Puts the address of one row of the account shown on the clipboard; true when main did. */
    copyAddress: async (account: string, chain: PopoverChain): Promise<boolean> => (await send({ type: 'copyAddress', account, chain })) === true,
    switchAccount: async (account: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'switchAccount', account })
      return isView(view) ? view : null
    },
    setNetwork: async (network: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'setNetwork', network })
      return isView(view) ? view : null
    },
    /** The wallet page, the backup of the account shown, or the import of a recovery phrase. */
    openWallet: (to: WalletTarget): void => { void send({ type: 'openWallet', to }) },
    /** The Ethereum node row, when the node is off. */
    openSettings: (): void => { void send({ type: 'openSettings' }) },
    /** The payments in progress, from the line that leads to them. */
    payments: async (): Promise<PopoverView | null> => {
      const view = await send({ type: 'payments' })
      return isView(view) ? view : null
    },
    /** The series of transactions sites are sending, from the line that leads to them. */
    series: async (): Promise<PopoverView | null> => {
      const view = await send({ type: 'series' })
      return isView(view) ? view : null
    },
    /** The Stop of one series, named by the id the view gave it; main honours it only if that view offered it. */
    stopSeries: async (series: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'stopSeries', series })
      return isView(view) ? view : null
    },
    back: async (): Promise<PopoverView | null> => {
      const view = await send({ type: 'back' })
      return isView(view) ? view : null
    },
    /** A button of one payment, named by the id the view gave it; main honours it only if that view offered it. */
    askAgain: async (payment: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'askAgain', payment })
      return isView(view) ? view : null
    },
    dismiss: async (payment: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'dismiss', payment })
      return isView(view) ? view : null
    },
    letGo: async (payment: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'letGo', payment })
      return isView(view) ? view : null
    },
    /** One press of the button that sets aside a file this version does not read; main counts the two. */
    setAside: async (payment: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'setAside', payment })
      return isView(view) ? view : null
    },
    /** The first press of a Dismiss that carries a risk; main arms it and answers with the view drawn as armed. */
    armDismiss: async (payment: string): Promise<PopoverView | null> => {
      const view = await send({ type: 'armDismiss', payment })
      return isView(view) ? view : null
    },
    close: (): void => { void send({ type: 'close' }) },
    /** Tells main how tall the rendered content is, so the popover sizes to it. */
    reportHeight: (height: number): void => { void send({ type: 'contentHeight', height }) }
  })
}
