// The files of the agent's site as the build makes them: what the manifest declares, and that no page of it, nor its worker, can name a way to the network.
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { REACHES } from '../../../../scripts/build/bundles/agent-build-data.js'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { manifestOf } from '../../../main/shipped-bundle/listed-files.js'
import { TOOL_CODES } from '../integration/codes/uses.js'
import { AGENT_DECLARATION, BUILD_WORKER_PATH } from '../integration/declaration.js'
import { AGENT_PACKET } from '../listing.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

let built: BuiltPacket
beforeAll(async () => {
  const [made] = await builtPackets(ROOT, { packets: [AGENT_PACKET], sites: [] })
  if (made === undefined) throw new Error('the agent packet was not made')
  built = made
}, 120_000)

const text = (path: string): string => new TextDecoder().decode(built.files.get(path))

describe('the files of the agent\'s site', () => {
  it('declare the agent in the manifest as any site that offers one does, with LLM_0_1 first and then the codes its tools are made from', () => {
    const read = manifestOf(built.files)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.manifest.integrations).toEqual([AGENT_DECLARATION])
    expect(AGENT_DECLARATION.uses?.map((use) => use.code)).toEqual(['LLM_0_1', ...TOOL_CODES])
    expect(AGENT_DECLARATION.uses?.slice(1).every((use) => use.optional === true)).toBe(true)
    expect(read.manifest.capabilities).toEqual({})
  })

  it('are the pages, the stylesheet, the picture, the three scripts and the manifest, and nothing else', () => {
    expect([...built.files.keys()].sort()).toEqual([MANIFEST_PATH, BUILD_WORKER_PATH, '/host.js', '/icon.svg', '/index.html', '/panel.css', '/panel.html', '/panel.js'].sort())
  })

  it('hold pages that name no way of their own to reach the network', () => {
    for (const path of ['/host.js', '/panel.js', BUILD_WORKER_PATH]) expect(text(path).length, path).toBeGreaterThan(1000)
    for (const path of ['/host.js', '/panel.js']) {
      for (const reach of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'RTCPeerConnection', 'WebTransport', 'SharedWorker']) expect(text(path).includes(reach), `${path} names ${reach}`).toBe(false)
    }
  })

  it('start one worker, from the hidden page and for the build alone, and the worker names no way to reach out or to start another', () => {
    const starts = (path: string): string[] => text(path).match(/new Worker\(/g) ?? []
    expect(starts('/host.js')).toHaveLength(1)
    expect(text('/host.js')).toContain(JSON.stringify(BUILD_WORKER_PATH))
    expect(starts('/panel.js')).toEqual([])
    for (const reach of REACHES) expect(text(BUILD_WORKER_PATH).includes(reach), `the worker names ${reach}`).toBe(false)
  })
})
