import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { findEvaluation } from '../../src/trust/score-provider.js'
import { answerPacketProviders, emptyProviderFiles, packetProviders } from './packet-answers.mjs'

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
      expect(env['ORIVON_TEST_IPFS_GATEWAYS']).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    } finally {
      await stop?.()
    }
  })

  it('adds its gateway after one the launch already names', async () => {
    const env: Record<string, string | undefined> = { ORIVON_TEST_IPFS_GATEWAYS: 'http://127.0.0.1:1' }
    const stop = await answerPacketProviders(env, appWith(provider('https://scores.example.eth/score')))
    try {
      expect(env['ORIVON_TEST_IPFS_GATEWAYS']).toMatch(/^http:\/\/127\.0\.0\.1:1,http:\/\/127\.0\.0\.1:\d+$/)
    } finally {
      await stop?.()
    }
  })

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
