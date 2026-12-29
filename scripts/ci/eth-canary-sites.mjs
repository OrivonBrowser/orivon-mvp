/**
 * The real `.eth` sites the nightly canary opens (src/packages/helios/e2e/e2e-eth-live.test.ts, ./eth-canary-packaged.mjs): the
 * only list of them. Each is published on IPFS by a different operator; `title` is what the site's own page is
 * titled, which no loading or error page carries.
 */
export const SITES = [
  { name: 'vitalik.eth', title: /Vitalik Buterin/i },
  { name: 'walletbeat.eth', title: /Walletbeat/i }
]

/**
 * The further sites the bad-network rows open one at a time (./eth-canary-network.mjs): other kinds of site than a
 * plain IPFS folder. `media` marks one that is a single video: its page has no title of its own, and shows once a picture or
 * a video on it has loaded.
 */
export const OTHER_SITES = [
  { name: 'id.orivon.eth', title: /Orivon ID/i },
  { name: 'virgil.eth', title: /^(virgil\.eth)?$/, media: true },
  { name: 'swarm.eth', title: /Swarm/i },
  { name: 'docs.swarm.eth', title: /Swarm/i },
  { name: 'evmnow.eth', title: /evm/i },
  { name: 'olivida.eth', title: /olivida/i }
]
