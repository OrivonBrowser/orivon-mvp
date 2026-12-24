// A page a developer serves from their own machine changes its manifest between two loads. Driven against the real broker, since
// what is asserted is what the origin ends up holding: the grants, and the limits the broker reads from the registered manifest.
import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../../../broker/index.js'
import { baseDeps } from '../../../broker/tests/index.test-helpers.js'
import type { Capabilities, CapabilityKind } from '../../../contracts/index.js'
import type { InstallConsentPrompt } from '../../consent/install-consent.js'
import { grantWithoutInstall, LocalAnswers } from '../grant-without-install.js'

const ORIGIN = 'http://127.0.0.1:4780'
const api = (...connect: string[]): Capabilities => ({ net: { https: { connect } } })
type Answer = (asked: readonly CapabilityKind[]) => readonly CapabilityKind[] | null

/** A local page, loaded again with `load`: what each load asked about, what it answered, and what the origin holds after it. */
function page () {
  const broker = createBroker(baseDeps())
  const answers = new LocalAnswers()
  const load = async (capabilities: Capabilities, answer: Answer = (asked) => asked) => {
    const consent = vi.fn<InstallConsentPrompt>(async (_origin, _manifest, asked) => answer(asked))
    const text = JSON.stringify({ orivonApiVersion: 0, id: 'dev.example.local', name: 'Local', version: '1.0.0', entry: 'index.html', capabilities })
    const result = await grantWithoutInstall({ broker, answers, consent, fetchManifest: async () => ({ ok: true, status: 200, text }) }, ORIGIN)
    expect(result.outcome).toBe('granted-without-install')
    return { asked: consent.mock.calls.map(([, , asked]) => asked), result }
  }
  const held = async (): Promise<Record<string, readonly string[]>> => Object.fromEntries((await broker.app.grants(ORIGIN)).map((grant) => [grant.capability, grant.patterns]))
  const declared = async (): Promise<Capabilities> => (await broker.app.manifest(ORIGIN)).capabilities
  return { broker, load, held, declared }
}

describe('a local page whose manifest changed since its last load', () => {
  it('is asked about more of what it holds, holds it once allowed, and loads again to use it', async () => {
    const { load, held } = page()
    await load(api('api.example.com:443'))
    const { asked, result } = await load(api('api.example.com:443', 'cdn.example.com:443'))
    expect(asked).toEqual([['https.connect']])
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443', 'cdn.example.com:443'] })
    expect(result).toMatchObject({ newlyRegistered: false, allowedMore: true })
  })

  it('is asked in one question about more of a held capability and a new one, each answered on its own', async () => {
    const { load, held } = page()
    await load(api('api.example.com:443'))
    const { asked } = await load({ ...api('*:443'), fs: {} }, () => ['fs'])
    expect(asked).toEqual([['https.connect', 'fs']])
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443'], fs: [] })
  })

  it('is asked nothing when nothing changed, or when it asks for less, and keeps what was granted', async () => {
    const { load, held } = page()
    const both = { ...api('api.example.com:443', 'cdn.example.com:443'), fs: {} }
    await load(both)
    for (const capabilities of [both, api('api.example.com:443'), {}]) {
      const { asked, result } = await load(capabilities)
      expect(asked).toEqual([])
      expect(result).not.toHaveProperty('allowedMore')
    }
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443', 'cdn.example.com:443'], fs: [] })
  })

  it('keeps the earlier grant after a no, and asks again only when the manifest declares something else', async () => {
    const { load, held } = page()
    await load(api('api.example.com:443'))
    expect((await load(api('*:443'), () => [])).asked).toHaveLength(1)
    expect((await load(api('*:443'))).asked).toEqual([])
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443'] })
    expect((await load(api('api.example.com:443', 'cdn.example.com:443'))).asked).toEqual([['https.connect']])
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443', 'cdn.example.com:443'] })
  })

  it('asks again about a new capability refused earlier once it is declared differently, and not before', async () => {
    const { load, held } = page()
    await load(api('*:443'), () => [])
    expect((await load(api('*:443'))).asked).toEqual([])
    expect((await load(api('api.example.com:443'))).asked).toEqual([['https.connect']])
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443'] })
  })

  it('asks again at the next load when the question was left unanswered', async () => {
    const { load, held } = page()
    await load(api('api.example.com:443'))
    expect((await load(api('*:443'), () => null)).asked).toHaveLength(1)
    expect(await held()).toEqual({ 'https.connect': ['api.example.com:443'] })
    expect((await load(api('*:443'))).asked).toHaveLength(1)
  })

  it('leaves a permission the person switched off as it is, for as long as the manifest declares it as it did', async () => {
    const { broker, load, held } = page()
    await load(api('api.example.com:443'))
    for (const grant of await broker.app.grants(ORIGIN)) await broker.revoke(ORIGIN, grant.id)
    await broker.recordDeclinedConsent(ORIGIN, ['https.connect'])
    expect((await load(api('api.example.com:443'))).asked).toEqual([])
    expect((await load(api('api.example.com:443'))).asked).toEqual([])
    expect(await held()).toEqual({})
    expect((await load(api('cdn.example.com:443'))).asked).toEqual([['https.connect']])
  })
})

// `covers()` sees no curve, quota or socket count: the broker reads them from the registered manifest, so a rise must not take effect unasked.
describe('a limit no pattern shows', () => {
  const sockets = (concurrentSockets: number): Capabilities => ({ net: { https: { connect: ['a.example.com:443'] }, concurrentSockets } })
  const cases: ReadonlyArray<readonly [string, CapabilityKind, Capabilities, Capabilities]> = [
    ['a curve', 'id', { id: { curves: ['secp256k1'] } }, { id: { curves: ['secp256k1', 'ed25519'] } }],
    ['a quota', 'fs', { fs: { quotaBytes: 1024 } }, { fs: { quotaBytes: 4096 } }],
    ['a socket count', 'https.connect', sockets(100), sockets(200)]
  ]

  it.each(cases)('keeps %s where it was until the person allows more, at the loads after a refusal too', async (_name, kind, before, after) => {
    const { load, declared } = page()
    await load(before)
    expect((await load(after, () => null)).asked).toEqual([[kind]])
    expect(await declared(), 'left unanswered').toEqual(before)
    expect((await load(after, () => [])).asked).toEqual([[kind]])
    expect(await declared(), 'refused').toEqual(before)
    expect((await load(after)).asked, 'refused as it is declared now').toEqual([])
    expect(await declared(), 'still refused at the next load').toEqual(before)
  })

  it.each(cases)('raises %s when the person allows it', async (_name, kind, before, after) => {
    const { load, declared } = page()
    await load(before)
    expect((await load(after)).asked).toEqual([[kind]])
    expect(await declared()).toEqual(after)
  })

  it('leaves the limit of one held capability alone when another is allowed more', async () => {
    const { load, declared, held } = page()
    await load({ ...api('api.example.com:443'), fs: { quotaBytes: 1024 } })
    await load({ ...api('*:443'), fs: { quotaBytes: 4096 } }, () => ['https.connect'])
    expect((await declared()).fs).toEqual({ quotaBytes: 1024 })
    expect(await held()).toEqual({ 'https.connect': ['*:443'], fs: [] })
  })
})
