// The balance reader over this process's standards: the nodes in the person's order, the router's internal door, the connection levels, and the router's read that
// keeps whether a node proved an answer. One reader serves the process, so its cache and its single flight are shared by every caller (`balances.ts`).
import { createRoutedProvenRead } from '../standards/routed-proven-read.js'
import type { StandardsService } from '../standards/standards-service.js'
import { answersGroup } from '../standards/standard-router.js'
import { createWalletBalances } from './balances.js'
import type { WalletBalances } from './balances.js'

export function balancesOverStandards (standards: StandardsService, now: () => number = Date.now): WalletBalances {
  return createWalletBalances({
    // The router's own walk, so a test build's stand-in for a node, which no row names, is a node the reads ask as the router does.
    nodesFor: (code) => standards.providers.walkFor(code)
      .filter((provider) => provider.codes.includes(code) && answersGroup(provider, code, 'read'))
      .map((provider) => ({ id: provider.id, name: provider.name })),
    callInternal: (...call) => standards.router.callInternal(...call),
    provenRead: createRoutedProvenRead(standards.router),
    levelOf: (id) => {
      const rating = standards.connectionLevels.levelOf(id)
      return rating === 'not rated' ? null : rating.level
    },
    now
  })
}
