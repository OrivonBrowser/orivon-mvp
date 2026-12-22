/**
 * The real `.eth` sites the nightly canary opens (src/packages/helios/e2e/e2e-eth-live.test.ts, ./eth-canary-packaged.mjs): the
 * only list of them. Each is published on IPFS by a different operator; `title` is what the site's own page is
 * titled, which no loading or error page carries.
 */
export const SITES = [
  { name: 'vitalik.eth', title: /Vitalik Buterin/i },
  { name: 'walletbeat.eth', title: /Walletbeat/i }
]
