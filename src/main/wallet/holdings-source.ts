// The holdings reader over this process: the money of the active Cryptos, the names the person knows their nodes by and the connection levels. One reader serves the
// process, so its cache and its single flight are shared by every caller (`holdings.ts`).
import type { StandardsService } from '../standards/standards-service.js'
import { createWalletHoldings } from './holdings.js'
import type { WalletHoldings } from './holdings.js'
import type { InstalledCryptos } from './installed-cryptos.js'

export function holdingsOverStandards (standards: StandardsService, cryptos: Pick<InstalledCryptos, 'moneyFor'>, now: () => number = Date.now): WalletHoldings {
  return createWalletHoldings({
    money: (code) => cryptos.moneyFor(code),
    // The router's own walk, so a test build's stand-in for a node, which no row names, is named as the router names it.
    nodeName: (code, id) => standards.providers.walkFor(code).find((provider) => provider.id === id)?.name,
    levelOf: (id) => {
      const rating = standards.connectionLevels.levelOf(id)
      return rating === 'not rated' ? null : rating.level
    },
    now
  })
}
