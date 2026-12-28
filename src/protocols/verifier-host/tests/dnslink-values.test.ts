import { describe, expect, it, vi } from 'vitest'
import { MAX_SOURCE_MESSAGE } from '../protocol.js'
import type { ResolveTxt } from '../../resolution/dnslink.js'
import { dnslinkValuesOf } from '../dnslink-values.js'

const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const request = (domain: string): Parameters<typeof dnslinkValuesOf>[0] => ({ kind: 'dnslink-values', domain })
const answering = (...texts: string[]): ResolveTxt => vi.fn(async () => texts.map((text) => [text]))

describe('the DNSLink values of a domain, for the shell', () => {
  it('answers the values DNS gives, sorted, and asks for the _dnslink name of the domain', async () => {
    const resolveTxt = answering(`dnslink=/ipns/${KEY}`, `dnslink=/ipfs/${CID}`, 'v=spf1 -all')
    const reply = await dnslinkValuesOf(request('Example.COM'), resolveTxt)
    expect(reply).toEqual({ ok: true, values: [`/ipfs/${CID}`, `/ipns/${KEY}`] })
    expect(resolveTxt).toHaveBeenCalledWith('_dnslink.example.com', expect.any(AbortSignal))
  })

  it('is not-found for a domain that publishes none', async () => {
    expect(await dnslinkValuesOf(request('example.com'), answering('v=spf1 -all'))).toMatchObject({ ok: false, failure: 'not-found' })
  })

  it('is unavailable when the lookup fails, with a reason no longer than a reply may carry', async () => {
    const reply = await dnslinkValuesOf(request('example.com'), async () => { throw new Error('x'.repeat(5000)) })
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(reply.ok ? 0 : reply.reason.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })

  it('refuses what is not a domain, and asks nobody', async () => {
    const resolveTxt = answering(`dnslink=/ipns/${KEY}`)
    for (const domain of [KEY, 'localhost', 'a b.com', 'example.com/path', '', `${'a'.repeat(64)}.com`, 'under_score.com']) {
      expect(await dnslinkValuesOf(request(domain), resolveTxt)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(resolveTxt).not.toHaveBeenCalled()
  })

  it('refuses a name under a domain the lookup refuses, which must not be named to a resolver, and answers in words that say why', async () => {
    const resolveTxt = Object.assign(answering(`dnslink=/ipns/${KEY}`), { refuses: (domain: string) => domain.endsWith('.tunnelled') })
    const reply = await dnslinkValuesOf(request('shop.tunnelled'), resolveTxt)
    expect(reply).toMatchObject({ ok: false, failure: 'refused', reason: expect.stringMatching(/found for a proxy/) })
    expect(resolveTxt).not.toHaveBeenCalled()
  })
})
