// What one window's wallet popover is built from: this process's wallet, read when the popover is asked for and not before, so a window
// made ahead of the wallet still opens. The window's own facts (is it private, are test networks on, how is a chain's node) come in
// as functions.
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { emptyTriageState } from '../../wallet/address-groups.js'
import type { SubsystemContext } from '../registry.js'
import { paymentsFeed, privatePaymentsFeed } from './payments-feed.js'
import { seriesViewOf } from './series-item.js'
import { onWalletReaders, walletReaders } from './wallet-readers.js'
import type { WalletPopoverSource } from './wallet-popover.js'
import { createWalletSummary } from './wallet-summary.js'
import { walletServices } from './wallet-subsystem.js'

export interface WindowFacts {
  readonly isPrivate: boolean
  readonly testnets: () => boolean
  /** How the node that answers a network module is. */
  readonly nodeWord: (module: string) => 'on' | 'starting' | 'off'
  /** Puts text on the clipboard. */
  readonly copy: (text: string) => void
}

/** What a private window is given of the series: none. It lists no site the normal windows are sending for, and has no Stop to offer. */
const NO_SERIES: WalletPopoverSource['series'] = { view: () => seriesViewOf([]), stop: () => false, onChange: () => () => {} }

export function walletPopoverSource (ctx: SubsystemContext, facts: WindowFacts, now: () => number = Date.now): WalletPopoverSource {
  const summary = createWalletSummary({
    isPrivate: facts.isPrivate,
    allowedInPrivate: () => ctx.integrations?.entries().some((entry) => entry.type === 'account' && allowedInPrivateWindows(entry)) ?? false,
    sources: async () => await (walletReaders()?.service.sources() ?? Promise.reject(new Error('the wallet has not started'))),
    accountOf: (entryId) => walletReaders()?.service.accountOf(entryId),
    speller: (code) => walletReaders()?.service.speller(code),
    triage: () => walletServices()?.triage.state() ?? emptyTriageState(),
    holdings: {
      peek: (query) => walletReaders()?.holdings.peek(query) ?? { balance: { state: 'none' } },
      read: async (query) => await (walletReaders()?.holdings.read(query) ?? Promise.reject(new Error('the wallet has not started')))
    },
    assets: () => walletReaders()?.assets() ?? [],
    title: (code) => walletReaders()?.title(code) ?? code,
    recent: (limit) => walletServices()?.signingLog.recent(limit) ?? [],
    testnets: facts.testnets,
    nodeWord: facts.nodeWord,
    now
  })
  return {
    summary: {
      addressOf: summary.addressOf,
      // A window opened before the wallet started has nothing to show yet; a private window never asks for the wallet.
      build: async (selection, reads) => walletReaders() === undefined && !facts.isPrivate ? { view: { state: 'setting-up' } } : await summary.build(selection, reads)
    },
    onBalances: (listener) => {
      // A popover opened before the wallet started has no holdings reader yet: it takes it, and redraws, when the wallet's state changes.
      let stopBalances = walletReaders()?.holdings.onChange(listener)
      const stopReaders = onWalletReaders(() => {
        stopBalances ??= walletReaders()?.holdings.onChange(listener)
        listener()
      })
      return () => { stopBalances?.(); stopReaders() }
    },
    copy: facts.copy,
    // A private window moves no file aside: its payments keep none, and its list does not offer the button.
    payments: facts.isPrivate ? privatePaymentsFeed(paymentsFeed) : paymentsFeed,
    series: facts.isPrivate ? NO_SERIES : {
      view: () => seriesViewOf(walletServices()?.series.list() ?? []),
      stop: (id) => walletServices()?.series.stop(id) ?? false,
      onChange: (listener) => {
        // A popover opened before the wallet started has no records to listen to yet: it listens, and redraws, when the wallet's state changes.
        let stopSeries = walletServices()?.series.onChange(listener)
        const stopReaders = onWalletReaders(() => {
          if (stopSeries !== undefined) return
          stopSeries = walletServices()?.series.onChange(listener)
          listener()
        })
        return () => { stopSeries?.(); stopReaders() }
      }
    }
  }
}
