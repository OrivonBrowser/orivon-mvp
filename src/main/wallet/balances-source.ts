// The balance reader over this process's standards: the nodes in the person's order, the router's internal door, the connection levels
// and the tracker, and the built-in light client's own read, which keeps whether it proved an answer. One reader serves the process, so
// its cache and its single flight are shared by every caller (`balances.ts`).
import { fail } from '../../broker/errors.js'
import { createEthProvenRead, ETH_NET_PROVIDER_ID } from '../standards/builtin-providers/eth-net.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import type { StandardsService } from '../standards/standards-service.js'
import { answersGroup } from '../standards/standard-router.js'
import { createWalletBalances } from './balances.js'
import type { WalletBalances } from './balances.js'
import { WALLET_PRINCIPAL } from './net-reads.js'

export function balancesOverStandards (standards: StandardsService, verifier: Pick<BuiltinVerifier, 'verifierEthRpc'> | undefined, now: () => number = Date.now): WalletBalances {
  const provenRead = verifier === undefined
    ? async (): Promise<never> => { throw fail('unavailable', 'no provider can answer this call now') }
    : createEthProvenRead(verifier as BuiltinVerifier, WALLET_PRINCIPAL)
  return createWalletBalances({
    nodesFor: (code) => standards.providers.providersFor(code)
      .filter((provider) => provider.codes.includes(code) && answersGroup(provider, code, 'read'))
      .map((provider) => ({ id: provider.id, name: provider.name })),
    lightClientId: ETH_NET_PROVIDER_ID,
    callInternal: (...call) => standards.router.callInternal(...call),
    provenRead,
    levelOf: (id) => {
      const rating = standards.connectionLevels.levelOf(id)
      return rating === 'not rated' ? null : rating.level
    },
    track: (info) => standards.tracker.start(info),
    waitWords: (code) => standards.view.lookup(code)?.waitWords ?? '',
    now
  })
}
