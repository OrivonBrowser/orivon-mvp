import { describe, expect, it } from 'vitest'
import { ProtocolAddresses } from '../address.js'
import { ENS } from '../ens/descriptor.js'
import { SWARM } from '../../packages/swarm/reader/tests/swarm-protocol.test-helpers.js'
import { IPFS } from '../../packages/ipfs/reader/tests/ipfs-protocol.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
/** The protocols a build with the IPFS package has: the table is the browser's, the descriptor the package's. */
const PROTOCOLS = [ENS, IPFS, SWARM]

function table (): ProtocolAddresses {
  const addresses = new ProtocolAddresses(PROTOCOLS)
  addresses.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'rfixproto', name: 'Fixture' } }])
  addresses.learnSchemes((name) => ({ 'swarm.eth': 'bzz', 'plain.eth': undefined })[name])
  return addresses
}

describe('schemeAddressOf', () => {
  const addresses = table()

  it.each([
    [`https://${CID}.ipfs.orivon/docs/a.html?x=1#top`, `ipfs://${CID}/docs/a.html?x=1#top`],
    ['https://en-wikipedia--on--ipfs-org.ipns.orivon/', 'ipns://en.wikipedia-on-ipfs.org/'],
    ['https://ipfs.orivon/QmAbc/x?y#z', 'ipfs://QmAbc/x?y#z'],
    ['https://ipfs.orivon/QmAbc', 'ipfs://QmAbc/'],
    ['https://hello.fixproto.orivon/x', 'fixproto://hello/x'],
    ['https://fixproto.orivon/hello/x', 'fixproto://hello/x'],
    [`https://x@${CID}.ipfs.orivon/a`, `ipfs://${CID}/a`]
  ])('shows %s as %s', (url, shown) => {
    expect(addresses.schemeAddressOf(url)).toBe(shown)
  })

  it.each([
    'https://example.com/', `http://${CID}.ipfs.orivon/`, `https://${CID}.ipfs.orivon:8443/`, 'https://ipfs.orivon/', 'https://nope.orivon/a/b', 'ipfs://vitalik.eth/', 'not a url', '',
    'https://vitalik.eth/blog/', 'https://swarm.eth/a/?b=1#c', 'https://plain.eth/'
  ])('is undefined for %j, which is no scheme\'s own address', (url) => {
    expect(addresses.schemeAddressOf(url)).toBeUndefined()
  })

  it('is undefined for a scheme that is not claimed, or no longer', () => {
    const ours = table()
    ours.claimSchemes([])
    expect(ours.schemeAddressOf('https://hello.fixproto.orivon/x')).toBeUndefined()
  })

  it('is what displayUrl shows wherever it answers, and never what displayUrl shows for a name under a top-level domain', () => {
    for (const url of [`https://${CID}.ipfs.orivon/a`, 'https://ipfs.orivon/QmAbc/x', 'https://hello.fixproto.orivon/x', `https://x@${CID}.ipfs.orivon/a`, 'https://swarm.eth/a/', 'https://vitalik.eth/', 'https://example.com/']) {
      const own = addresses.schemeAddressOf(url)
      if (own !== undefined) expect(addresses.displayUrl(url), url).toBe(own)
      else expect(addresses.displayUrl(url), url).not.toMatch(/^(ipfs|ipns|fixproto):\/\//)
    }
  })
})
