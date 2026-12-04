// The one door core uses to reach the web3:// package: the declaration the browser ships for it, the hash it pinned the bundle's files under, and the shipped integration
// (its declaration, principal and the spec its host is started from) that the grant seed and the host start read from the list of every package. Nothing else under
// src/packages/web3/ is imported from outside it. Tied to Electron through the host service types of `host-spec.ts`.
export { WEB3_DECLARATION, WEB3_NAME, WEB3_ORIGIN, WEB3_ROW_ID, WEB3_SCHEME } from '../integration/declaration.js'
export { embeddedWeb3BundleHash } from './embedded.js'
export { WEB3_SHIPPED } from './host-spec.js'
