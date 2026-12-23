import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { listedFiles } from '../../../main/shipped-bundle/listed-files.js'
import { runsPrograms } from '../../../main/integrations/declared-sockets.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { PREINSTALLED_PACKETS } from '../../preinstalled.js'
import { CLAUDE_CODE_DECLARATION, CLAUDE_CODE_ENTRY, CLAUDE_CODE_GUI, CLAUDE_CODE_GUI_SCRIPT_PATH, CLAUDE_CODE_ICON, CLAUDE_CODE_SCRIPT_PATH } from '../integration/declaration.js'
import { CLAUDE_CODE_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'fetch(', 'electron', 'node:', 'child_process']

let built: BuiltPacket | undefined
beforeAll(async () => { built = (await builtPackets(ROOT, { packets: [CLAUDE_CODE_PACKET], sites: [] }))[0] }, 120_000)

describe('the Claude Code package as a packet', () => {
  it('is carried by the build, and no start adds it: its one listed integration runs a program, whose grant is asked of the person', () => {
    expect(PREINSTALLED_PACKETS).toContain(CLAUDE_CODE_PACKET)
    expect(CLAUDE_CODE_PACKET.ids).toEqual([CLAUDE_CODE_DECLARATION.id])
    expect(runsPrograms(CLAUDE_CODE_DECLARATION)).toBe(true)
    expect(originOf(CLAUDE_CODE_PACKET)).toBe('https://claude-code.orivon.eth')
  })

  it('builds into the files of a site that declares its one integration', async () => {
    const files = built?.files as ReadonlyMap<string, Uint8Array>
    expect([...files.keys()].sort()).toEqual([`/${CLAUDE_CODE_ENTRY}`, `/${CLAUDE_CODE_GUI}`, `/${CLAUDE_CODE_ICON}`, CLAUDE_CODE_SCRIPT_PATH, CLAUDE_CODE_GUI_SCRIPT_PATH, MANIFEST_PATH].sort())
    const read = await listedFiles(originOf(CLAUDE_CODE_PACKET), files)
    expect(read.ok).toBe(true)
    if (read.ok) expect(read.manifest.integrations).toEqual([CLAUDE_CODE_DECLARATION])
  })

  it('says whose terms apply where the person adds it: in the description the package states', async () => {
    const read = await listedFiles(originOf(CLAUDE_CODE_PACKET), built?.files as ReadonlyMap<string, Uint8Array>)
    const description = read.ok ? read.manifest.package?.description ?? '' : ''
    expect(description).toMatch(/your own Claude Code, under your plan/)
    expect(description).toMatch(/never reads, copies or keeps its sign-in/)
    expect(description).toMatch(/does not permit third-party developers[^]*responsibility for how you use your plan is yours/)
  })

  it('has page scripts that reach no network and nothing of Node or the browser: the hidden page fetches the browser\'s offer of the earlier choices on its own origin, and no address of another', () => {
    expect(Object.keys(CLAUDE_CODE_DECLARATION.capabilities ?? {})).toEqual(['native'])
    for (const path of [CLAUDE_CODE_SCRIPT_PATH, CLAUDE_CODE_GUI_SCRIPT_PATH]) {
      const script = new TextDecoder().decode(built?.files.get(path))
      expect(script.length).toBeGreaterThan(500)
      const host = path === CLAUDE_CODE_SCRIPT_PATH
      for (const reach of REACHES) if (!(host && reach === 'fetch(')) expect(script.includes(reach), `${path} names ${reach}`).toBe(false)
      if (host) {
        expect(script.match(/window\.fetch\(/g)).toHaveLength(1)
        expect(script).toContain('/.orivon-offer/')
        expect(script).not.toMatch(/fetch\(\s*["'`](?:https?:)?\/\//)
      }
    }
  })
})
