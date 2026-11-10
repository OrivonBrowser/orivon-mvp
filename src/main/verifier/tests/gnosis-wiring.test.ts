import { describe, expect, it, vi } from 'vitest'
import { effectiveGnosisServers } from '../eth-servers.js'
import { createGnosisWiring } from '../gnosis-wiring.js'

// The wiring names the files of the build, which an `electron` import locates.
const build = vi.hoisted(() => ({ found: { ok: false, reason: 'not here' } as { ok: true, directory: string } | { ok: false, reason: string } }))
vi.mock('../gnosis-client.js', () => ({ gnosisClientFiles: [], locateGnosisClient: async () => build.found }))

const KEY = 'FAKE-KEY-0123456789abcdef'

function wiringWith (choice: 'orivon' | 'custom') {
  const wiring = createGnosisWiring({ asksServers: () => false, get: async () => ({}) })
  wiring.servers.configure(() => effectiveGnosisServers({ choice, rpcs: `https://gnosis.example/v3/${KEY}\nhttp://127.0.0.1:8545`, beacon: '' }))
  wiring.servers.forHost()
  return wiring
}

describe('what the main log says when Gnosis Chain\'s light client starts', () => {
  it('names the person\'s servers masked, once for each start, before the status it reports', () => {
    const wiring = wiringWith('custom')
    const first = wiring.reported({ state: 'starting' })
    expect(first).toEqual([{ level: 'log', text: "Gnosis light client asks your own servers: https://gnosis.example/••••, http://127.0.0.1:8545; Orivon's Gnosis beacon server" }])
    expect(JSON.stringify(first)).not.toContain(KEY)
    expect(wiring.reported({ state: 'syncing', since: 1 })).toEqual([])
    expect(wiring.reported({ state: 'synced', block: 5, at: 1 })).toEqual([{ level: 'log', text: 'Gnosis light client synced at block 5' }])
  })

  it('says it again when the client has stopped and starts again, and when the host went away and it starts in the next one', () => {
    const wiring = wiringWith('custom')
    wiring.reported({ state: 'starting' })
    wiring.reported({ state: 'off' })
    expect(wiring.reported({ state: 'starting' }).map((line) => line.text)).toEqual([expect.stringContaining('asks your own servers')])
    wiring.hostGone()
    expect(wiring.reported({ state: 'syncing', since: 1 }).map((line) => line.text)).toEqual([expect.stringContaining('asks your own servers')])
  })

  it('puts the start line before a failure of the first state, and keeps the failure line', () => {
    const wiring = wiringWith('custom')
    const lines = wiring.reported({ state: 'failed', reason: 'no recent Gnosis Chain checkpoint could be fetched', retryAt: undefined })
    expect(lines.map((line) => line.text)).toEqual([expect.stringContaining('asks your own servers'), 'Gnosis light client failed: no recent Gnosis Chain checkpoint could be fetched'])
  })

  it('says nothing about servers while Orivon\'s are asked', () => {
    const wiring = wiringWith('orivon')
    expect(wiring.reported({ state: 'starting' })).toEqual([])
    expect(wiring.reported({ state: 'syncing', since: 1 })).toEqual([])
  })

  it('names the servers the client was started with, not ones chosen since', () => {
    const wiring = wiringWith('custom')
    wiring.servers.configure(() => effectiveGnosisServers({ choice: 'orivon', rpcs: '', beacon: '' }))
    expect(wiring.reported({ state: 'starting' }).map((line) => line.text)).toEqual([expect.stringContaining('asks your own servers')])
  })
})

describe('what the main log says when the files of Gnosis Chain\'s light client cannot be found', () => {
  const lines: Array<{ level: string, text: string }> = []
  const wired = () => {
    lines.length = 0
    return createGnosisWiring({ asksServers: () => false, get: async () => ({}), note: (line) => { lines.push(line) } })
  }

  it('says why once, in the words of a failure, since no client runs to report it, and again when the reason changes', async () => {
    build.found = { ok: false, reason: 'the Gnosis light client\'s file index.js is missing from /somewhere' }
    const wiring = wired()
    await wiring.hostInputs.artifact()
    await wiring.hostInputs.artifact()
    expect(lines).toEqual([{ level: 'error', text: 'Gnosis light client failed: the Gnosis light client\'s file index.js is missing from /somewhere' }])
    build.found = { ok: false, reason: 'the Gnosis light client\'s file index.js is not the one this build pins' }
    await wiring.hostInputs.artifact()
    expect(lines.map((line) => line.text)).toEqual([expect.stringContaining('is missing'), expect.stringContaining('is not the one this build pins')])
  })

  it('says it again when the files were found in between and are lost once more', async () => {
    build.found = { ok: false, reason: 'not here' }
    const wiring = wired()
    await wiring.hostInputs.artifact()
    build.found = { ok: true, directory: '/build' }
    await wiring.hostInputs.artifact()
    build.found = { ok: false, reason: 'not here' }
    await wiring.hostInputs.artifact()
    expect(lines.map((line) => line.text)).toEqual(['Gnosis light client failed: not here', 'Gnosis light client failed: not here'])
  })

  it('says nothing when the files are found, and keeps working without a place to say it', async () => {
    build.found = { ok: true, directory: '/build' }
    const wiring = wired()
    await wiring.hostInputs.artifact()
    expect(lines).toEqual([])
    build.found = { ok: false, reason: 'not here' }
    await createGnosisWiring({ asksServers: () => false, get: async () => ({}) }).hostInputs.artifact()
  })
})
