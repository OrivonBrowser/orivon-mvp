// What one window's wallet popover is built from: this process's wallet, read when the popover is asked for and not before, so a window
// made ahead of the wallet still opens. The window's own facts (is it private, are test networks on, how is the Ethereum node) come in
// as functions.
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import { emptyTriageState } from '../../wallet/address-groups.js'
import type { SubsystemContext } from '../registry.js'
import { paymentsFeed, privatePaymentsFeed } from './payments-feed.js'
import { seriesViewOf } from './series-item.js'
import { walletReaders } from './wallet-readers.js'
import { walletHealth } from './wallet-health.js'
import type { WalletPopoverSource } from './wallet-popover.js'
import { createWalletSummary } from './wallet-summary.js'
import { walletServices } from './wallet-subsystem.js'

export interface WindowFacts {
  readonly isPrivate: boolean
  readonly testnets: () => boolean
  readonly ethNode: () => 'on' | 'starting' | 'off'
  /** Puts text on the clipboard. */
  readonly copy: (text: string) => void
}

/** What a private window is given of the series: none. It lists no site the normal windows are sending for, and has no Stop to offer. */
const NO_SERIES: WalletPopoverSource['series'] = { view: () => seriesViewOf([]), stop: () => false, onChange: () => () => {} }

export function walletPopoverSource (ctx: SubsystemContext, facts: WindowFacts, now: () => number = Date.now): WalletPopoverSource {
  const summary = createWalletSummary({
    isPrivate: facts.isPrivate,
    allowedInPrivate: () => ctx.integrations?.entries().some((entry) => entry.type === 'account' && allowedInPrivateWindows(entry)) ?? false,
    health: walletHealth.account,
    sources: async () => await (walletReaders()?.service.sources() ?? Promise.reject(new Error('the wallet has not started'))),
    accountOf: (entryId) => walletReaders()?.service.accountOf(entryId),
    triage: () => walletServices()?.triage.state() ?? emptyTriageState(),
    balances: {
      peek: (query) => walletReaders()?.balances.peek(query) ?? { ethereum: { state: 'none' }, bitcoin: { state: 'none' }, prices: {} },
      read: async (query) => await (walletReaders()?.balances.read(query) ?? Promise.reject(new Error('the wallet has not started')))
    },
    recent: (limit) => walletServices()?.signingLog.recent(limit) ?? [],
    testnets: facts.testnets,
    ethNode: facts.ethNode,
    now
  })
  return {
    summary: {
      addressOf: summary.addressOf,
      // A window opened before the wallet started has nothing to show yet; a private window never asks for the wallet.
      build: async (selection, reads) => walletReaders() === undefined && !facts.isPrivate ? { view: { state: 'setting-up' } } : await summary.build(selection, reads)
    },
    onBalances: (listener) => {
      // A popover opened before the wallet started has no balance reader yet: it takes it, and redraws, when the wallet's state changes.
      let stopBalances = walletReaders()?.balances.onChange(listener)
      const stopHealth = walletHealth.onChange(() => {
        stopBalances ??= walletReaders()?.balances.onChange(listener)
        listener()
      })
      return () => { stopBalances?.(); stopHealth() }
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
        const stopHealth = walletHealth.onChange(() => {
          if (stopSeries !== undefined) return
          stopSeries = walletServices()?.series.onChange(listener)
          listener()
        })
        return () => { stopSeries?.(); stopHealth() }
      }
    }
  }
}
