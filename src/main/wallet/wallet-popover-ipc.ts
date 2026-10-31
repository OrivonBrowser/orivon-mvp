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
import type { PopoverChain, PopoverView, WalletTarget } from './wallet-popover-view.js'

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
  | { type: 'close' }

const CHAINS: readonly unknown[] = ['ethereum', 'bitcoin', 'nostr']
const TARGETS: readonly unknown[] = ['wallet', 'backup', 'import']

/** What main does for the popover; each is the window's own, never something the page names. */
export interface WalletPopoverActions {
  readonly summary: Pick<WalletSummary, 'addressOf' | 'build'>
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

export function registerWalletPopoverIpc (panel: WebContents, panelUrl: string, actions: WalletPopoverActions, onContentHeight: (height: number) => void): () => void {
  let selection: Selection = {}
  let last: Built | undefined
  let generation = 0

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
      .then((built) => { if (built !== undefined && !panel.isDestroyed()) panel.send(WALLET_POPOVER_CHANGED_CHANNEL, built.view satisfies PopoverView) })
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

  panel.ipc.handle(WALLET_POPOVER_COMMAND_CHANNEL, async (event: IpcMainInvokeEvent, command: WalletPopoverCommand): Promise<PopoverView | boolean | undefined> => {
    if (!isFromWalletPopover(event, panel, panelUrl)) return undefined
    switch (command.type) {
      case 'summary':
        return (await rebuild(true))?.view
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
        return (await rebuild(true))?.view
      }
      case 'setNetwork': {
        if (!isNetwork(command.network) || last?.shown?.networks.includes(command.network) !== true) return undefined
        selection = { ...selection, network: command.network }
        return (await rebuild(true))?.view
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
  return () => { closed = true; clearTimeout(retry); stopListening(); generation += 1 }
}
