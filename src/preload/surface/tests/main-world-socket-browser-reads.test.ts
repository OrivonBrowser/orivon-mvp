import { describe, expect, it } from 'vitest'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

// orivon.app.clientId and orivon.integrations.installed's own installOrivon wiring, a sibling of ./main-world-socket-trust.test.ts for
// the same reason: ./main-world-socket.test.ts has no room.

interface OrivonBrowserReads {
  app: { clientId: () => Promise<string> }
  integrations: { installed: () => Promise<ReadonlyArray<{ package: string, builtIn: boolean }>>, install: (request: { address: string, sha256: string, package?: string }) => Promise<string> }
}

function install (bridge: ReturnType<typeof fakeBridge>): OrivonBrowserReads {
  const target: Record<string, unknown> = {}
  installWithStreams(bridge, LIMITS, target)
  return asPage(target.orivon) as unknown as OrivonBrowserReads
}

const refusal = (code: string): Error => Object.assign(new Error('refused'), { name: 'OrivonError', code })

describe('installOrivon -- app.clientId', () => {
  it('delegates to bridge.appClientId and resolves its answer unchanged', async () => {
    const bridge = fakeBridge(fakeSocketBridgeResult())
    bridge.appClientId = async () => 'cd'.repeat(32)
    expect(await install(bridge).app.clientId()).toBe('cd'.repeat(32))
  })

  it('rejects with the broker\'s own code when the bridge does, denied and unavailable alike', async () => {
    for (const code of ['denied', 'unavailable']) {
      const bridge = fakeBridge(fakeSocketBridgeResult())
      bridge.appClientId = async () => { throw refusal(code) }
      await expect(install(bridge).app.clientId()).rejects.toMatchObject({ code })
    }
  })
})

describe('installOrivon -- integrations.installed', () => {
  it('delegates to bridge.integrationsInstalled and resolves its answer unchanged', async () => {
    const bridge = fakeBridge(fakeSocketBridgeResult())
    bridge.integrationsInstalled = async () => [{ package: 'orivon.ipfs', name: 'IPFS', types: ['network-node'], members: 1, builtIn: true }]
    expect(await install(bridge).integrations.installed()).toEqual([{ package: 'orivon.ipfs', name: 'IPFS', types: ['network-node'], members: 1, builtIn: true }])
  })

  it('rejects with the broker\'s own code when the bridge does', async () => {
    const bridge = fakeBridge(fakeSocketBridgeResult())
    bridge.integrationsInstalled = async () => { throw refusal('denied') }
    await expect(install(bridge).integrations.installed()).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('installOrivon -- integrations.install', () => {
  const REQUEST = { address: 'ipfs://bafy', sha256: `sha256:${'ab'.repeat(32)}`, package: 'com.example.tools' }

  it('hands the request to bridge.integrationsInstall and resolves the word it answers', async () => {
    const seen: unknown[] = []
    const bridge = fakeBridge(fakeSocketBridgeResult())
    bridge.integrationsInstall = async (request) => { seen.push(request); return 'installed' }
    expect(await install(bridge).integrations.install(REQUEST)).toBe('installed')
    expect(seen).toEqual([REQUEST])
  })

  it('rejects with the broker\'s own code when the bridge does', async () => {
    const bridge = fakeBridge(fakeSocketBridgeResult())
    bridge.integrationsInstall = async () => { throw refusal('invalid') }
    await expect(install(bridge).integrations.install(REQUEST)).rejects.toMatchObject({ code: 'invalid' })
  })
})
