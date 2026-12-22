// What the integrations' own checks read of the grant ledger: the patterns a kind is granted over to a principal now. The broker's
// `app.grantedPatternsSync` is `ledger.currentGrant(principal, kind)?.patterns`, so a grant the person's record never held is read here
// all the same, and a grant that is gone from the ledger is gone from every check at once. `isRegisteredSync` says whether the ledger has been told of a principal at all. Types only.
import type { Broker } from '../../broker/broker-contracts.js'

/** The ledger as the checks of an installed Account's devices and camera read it, each time they decide and never kept. */
export type LedgerReading = Pick<Broker['app'], 'grantedPatternsSync' | 'isRegisteredSync'>
