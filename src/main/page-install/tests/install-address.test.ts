import { describe, expect, it } from 'vitest'
import { contentOrigin, isBundleHash } from '../install-address.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const REFERENCE = 'ab'.repeat(32)

describe('the address a page names a bundle by', () => {
  it('is an IPFS content identifier, served at the origin of that content', () => {
    expect(contentOrigin(`ipfs://${CID}`)).toBe(`https://${CID}.ipfs.orivon`)
  })

  it('is a Swarm reference, served at the origin of that content', () => {
    const origin = contentOrigin(`bzz://${REFERENCE}`)
    expect(origin).toMatch(/^https:\/\/[a-z0-9]+\.bzz\.orivon$/)
  })

  it('is nothing that a name, a key, a path or another scheme can stand for', () => {
    for (const address of ['', 'ipfs://', `ipfs://${CID}/index.html`, `ipfs://${CID}/`, `ipfs://${CID}?x=1`, 'ipfs://vitalik.eth', 'ipns://k51qzi5uqu5dieergd022quytrbuyeiig2craxag5q94mlwa4q4u0kvmdkf39j', 'bzz://swarm.eth', `bzz://${REFERENCE.slice(1)}`, 'https://example.com', `https://${CID}.ipfs.orivon`, `http://${CID}.ipfs.orivon`, `IPFS://${CID}`, ` ipfs://${CID}`, `ipfs://${CID} `, 'ipfs://not a cid']) {
      expect(contentOrigin(address), JSON.stringify(address)).toBeUndefined()
    }
  })
})

describe('the hash a page names', () => {
  it('is `sha256:` and 64 lower-case hex digits, as the install computes a bundle\'s root', () => {
    expect(isBundleHash(`sha256:${'a1'.repeat(32)}`)).toBe(true)
  })

  it('is nothing else', () => {
    for (const text of ['', 'sha256:', `sha256:${'a'.repeat(63)}`, `sha256:${'a'.repeat(65)}`, `sha256:${'A'.repeat(64)}`, `SHA256:${'a'.repeat(64)}`, 'a'.repeat(64), `sha256:${'g'.repeat(64)}`, `sha256:${'a'.repeat(64)}\n`]) {
      expect(isBundleHash(text), JSON.stringify(text)).toBe(false)
    }
  })
})
