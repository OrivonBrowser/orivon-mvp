// The one door core uses to reach the AI models package's main side: the move of the connections an earlier version kept into the package's page (`./lend-carry.ts`). It passes on the package's packet listing
// (`../listing.ts`), which the build's list reads in plain Node. The package's files are built from `../packet.ts`; what the browser does with them is the install every added integration takes. Nothing else
// under src/packages/models/ is imported from outside it but that listing.
export { MODELS_PACKET } from '../listing.js'
export { lendModelCarry } from './lend-carry.js'
export type { LendModelCarry } from './lend-carry.js'
