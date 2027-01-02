// The apps of the built-in catalogue, by id, each with the `host` of the address it opens at: data the build ships, read by core as a list and named nowhere else
// in it. They are also the sites whose installs the usage statistics count by name (`../main/integrations/featured-origins.ts`), so an app added here is one more that a person's
// report can name: the privacy notice says so first. The new tab features more apps, in `src/renderer/newtab/featured/featured.json`; a test keeps the entries both have level.
// Like `preinstalled.ts`, this file is no package: core imports it, and it imports nothing.

export interface FeaturedApp {
  readonly id: string
  readonly name: string
  /** The name the app opens at, which is also the origin its pages ask from. */
  readonly host: string
  readonly summary: string
}

export const FEATURED_APPS: readonly FeaturedApp[] = [
  { id: 'explore', name: 'Explore', host: 'explore.orivonstack.eth', summary: 'Find Web3sites and see how they score.' },
  { id: 'store', name: 'Orivon Store', host: 'store.orivon.eth', summary: 'Find integrations to add to your browser.' },
  { id: 'webtorrent', name: 'WebTorrent', host: 'webtorrent.orivonstack.eth', summary: 'Download and share files over BitTorrent.' },
  { id: 'asgardex', name: 'ASGARDEX', host: 'asgardex.orivonstack.eth', summary: 'Swap assets across blockchains with THORChain.' },
  { id: 'ledgerwallet', name: 'Ledger Wallet', host: 'ledgerwallet.orivonstack.eth', summary: 'Manage the crypto kept on a Ledger device.' },
  { id: 'thelounge', name: 'The Lounge', host: 'thelounge.orivonstack.eth', summary: 'Chat on IRC from the browser.' }
]
