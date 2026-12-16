import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findEvaluation } from '../../src/trust/score-provider.js'
import { answerPacketProviders, emptyProviderFiles, packetProviders, refusedProviderNames } from './packet-answers.mjs'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** An app folder whose packet store holds one packet per manifest. */
function appWith (...manifests: readonly unknown[]): string {
  const app = mkdtempSync(join(tmpdir(), 'orivon-packet-answers-'))
  folders.push(app)
  manifests.forEach((manifest, index) => {
    const folder = join(app, 'out', 'main', 'packets', `orivon.packet${String(index)}`, '.well-known')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'orivon.json'), JSON.stringify(manifest))
  })
  return app
}

const provider = (address: string, name = 'Scores'): unknown => ({ integrations: [{ type: 'web3-score', id: 'scores', name, address }] })

describe('the answer a test launch gives the provider a built packet names', () => {
  it('finds each .eth provider the packet store declares, its folder and its name', async () => {
    const app = appWith(provider('https://scores.example.eth/score'), provider('https://other.example.eth', 'Other'), { integrations: [{ type: 'node', id: 'n' }] })
    expect(await packetProviders(app)).toEqual([
      { host: 'scores.example.eth', folder: 'score', name: 'Scores' },
      { host: 'other.example.eth', folder: '', name: 'Other' }
    ])
  })

  it('finds none in an app with no packet store, a provider off a name the verifier serves, or a manifest it cannot read', async () => {
    expect(await packetProviders(appWith())).toEqual([])
    expect(await packetProviders(appWith(provider('https://scores.example.com/score'), provider('ipfs://bafyexample'), 'not a manifest'))).toEqual([])
  })

  it('maps the provider\'s name to a site the launch serves, and stops serving when told', async () => {
    const env: Record<string, string | undefined> = {}
    const stop = await answerPacketProviders(env, appWith(provider('https://scores.example.eth/score')))
    expect(stop).toBeTypeOf('function')
    try {
      expect(JSON.parse(env['ORIVON_TEST_ETH_FIXTURES'] ?? 'null')).toEqual({ 'scores.example.eth': expect.stringMatching(/^ipfs:\/\/\w+$/) })
      // The launch reads no gateway list of its own: the IPFS reader's declared names are what a gateway answers under, and a build with no such packet maps none.
      expect(env['ORIVON_TEST_INTEGRATION_SERVERS']).toBeUndefined()
    } finally {
      await stop?.()
    }
  })

  it('answers the first name the IPFS reader declares over HTTPS, trusted by the launch, and refuses the others', async () => {
    const app = appWith(provider('https://scores.example.eth/score'))
    const folder = join(app, 'out', 'main', 'packets', 'ipfs', '.well-known')
    mkdirSync(folder, { recursive: true })
    const connect = ['first.example:443', 'second.example:443', 'names.example:443']
    writeFileSync(join(folder, 'orivon.json'), JSON.stringify({ integrations: [{ type: 'protocol', id: 'ipfs', schemes: ['ipfs', 'ipns'], capabilities: { net: { https: { connect } } } }] }))
    const env: Record<string, string | undefined> = {}
    const stop = await answerPacketProviders(env, app)
    try {
      const servers = JSON.parse(env['ORIVON_TEST_INTEGRATION_SERVERS'] ?? 'null') as Record<string, number>
      expect(Object.keys(servers)).toEqual(connect)
      expect(servers['first.example:443']).toBeGreaterThan(1)
      expect([servers['second.example:443'], servers['names.example:443']]).toEqual([1, 1])
      expect(env['NODE_EXTRA_CA_CERTS']).toMatch(/cert\.pem$/)
    } finally {
      await stop?.()
    }
  }, 60_000)

  it('adds the gateway\'s certificate to the ones the launch already trusts, so a spec\'s own server stays trusted', async () => {
    const app = appWith(provider('https://scores.example.eth/score'))
    const folder = join(app, 'out', 'main', 'packets', 'ipfs', '.well-known')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'orivon.json'), JSON.stringify({ integrations: [{ type: 'protocol', id: 'ipfs', schemes: ['ipfs'], capabilities: { net: { https: { connect: ['first.example:443'] } } } }] }))
    const own = join(app, 'own.pem')
    const pem = '-----BEGIN CERTIFICATE-----\nc3BlYydzIG93biBzZXJ2ZXI=\n-----END CERTIFICATE-----\n'
    writeFileSync(own, pem)
    const env: Record<string, string | undefined> = { NODE_EXTRA_CA_CERTS: own }
    const stop = await answerPacketProviders(env, app)
    try {
      const trusted = env['NODE_EXTRA_CA_CERTS'] ?? ''
      expect(trusted, 'the path the launch hands the app').not.toBe('')
      const bundle = readFileSync(trusted, 'utf8')
      expect(bundle, 'the spec\'s own certificate is still there').toContain(pem)
      expect(bundle.match(/-----BEGIN CERTIFICATE-----/g), 'and the gateway\'s beside it').toHaveLength(2)
      expect(readFileSync(own, 'utf8'), 'the file the spec wrote is not touched').toBe(pem)
    } finally {
      await stop?.()
    }
  }, 60_000)

  it('leaves a launch that names fixtures of its own, and a build with no provider, as they are', async () => {
    const own: Record<string, string | undefined> = { ORIVON_TEST_ETH_FIXTURES: '{}' }
    expect(await answerPacketProviders(own, appWith(provider('https://scores.example.eth/score')))).toBeUndefined()
    expect(own).toEqual({ ORIVON_TEST_ETH_FIXTURES: '{}' })
    const bare: Record<string, string | undefined> = {}
    expect(await answerPacketProviders(bare, appWith())).toBeUndefined()
    expect(bare).toEqual({})
  })

  it('leaves a launch that asks for no answers an ordinary build, and does not pass the request on to the app', async () => {
    const env: Record<string, string | undefined> = { ORIVON_TEST_PROVIDER_ANSWERS: 'off' }
    expect(await answerPacketProviders(env, appWith(provider('https://scores.example.eth/score')))).toBeUndefined()
    expect(env).toEqual({})
  })

  it('leaves a launch whose list of pre-installed packets holds none, since nothing asks the provider and no fixture names are wanted', async () => {
    const app = appWith(provider('https://scores.example.eth/score'))
    const none = join(app, 'none.json')
    writeFileSync(none, JSON.stringify({ sites: [], packets: [] }))
    const env: Record<string, string | undefined> = { ORIVON_TEST_PREINSTALLED_SITES: none }
    expect(await answerPacketProviders(env, app)).toBeUndefined()
    expect(env).toEqual({ ORIVON_TEST_PREINSTALLED_SITES: none })
    const sitesOnly = join(app, 'sites-only.json')
    writeFileSync(sitesOnly, JSON.stringify({ sites: [] }))
    const stop = await answerPacketProviders({ ORIVON_TEST_PREINSTALLED_SITES: sitesOnly }, app)
    expect(stop).toBeDefined()
    await stop?.()
  })

  it('holds the name of each provider the packet store declares with no records, so a rig\'s launch has the provider refused at once and starts no gateway', async () => {
    const app = appWith(provider('https://scores.example.eth/score'), provider('https://other.example.eth', 'Other'), provider('https://scores.example.com/score'))
    expect(await refusedProviderNames({}, app)).toEqual({ 'scores.example.eth': {}, 'other.example.eth': {} })
    expect(await refusedProviderNames({}, appWith())).toEqual({})
  })

  it('holds no provider name for a launch that asks for no answers or lists no packets, as it adds no packet whose provider is read', async () => {
    const app = appWith(provider('https://scores.example.eth/score'))
    expect(await refusedProviderNames({ ORIVON_TEST_PROVIDER_ANSWERS: 'off' }, app)).toEqual({})
    const none = join(app, 'none.json')
    writeFileSync(none, JSON.stringify({ sites: [], packets: [] }))
    expect(await refusedProviderNames({ ORIVON_TEST_PREINSTALLED_SITES: none }, app)).toEqual({})
    const sitesOnly = join(app, 'sites-only.json')
    writeFileSync(sitesOnly, JSON.stringify({ sites: [] }))
    expect(await refusedProviderNames({ ORIVON_TEST_PREINSTALLED_SITES: sitesOnly }, app)).toEqual({ 'scores.example.eth': {} })
  })

  it('serves the description and, for every integration bucket, a file that holds no evaluation, so a lookup the provider judged nothing about is settled as none', () => {
    const files = emptyProviderFiles('score', 'Scores')
    expect(JSON.parse(files['score/provider.json'] ?? 'null')).toEqual({ standard: 'orivon-web3-score/1', name: 'Scores', bucketHexChars: 2 })
    const buckets = Object.keys(files).filter((path) => path.startsWith('score/integration/'))
    expect(buckets).toHaveLength(256)
    for (const path of ['score/integration/00.json', 'score/integration/7f.json', 'score/integration/ff.json']) {
      const bucket = path.slice('score/integration/'.length, -'.json'.length)
      expect(findEvaluation(JSON.parse(files[path] ?? 'null'), 'integration', bucket, 'any:id'), path).toEqual({ kind: 'none' })
    }
    expect(Object.keys(emptyProviderFiles('', 'Scores')).slice(0, 2)).toEqual(['provider.json', 'integration/00.json'])
  })
})
