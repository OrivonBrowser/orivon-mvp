import { beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { listedFiles } from '../../../main/shipped-bundle/listed-files.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { PREINSTALLED_PACKETS } from '../../preinstalled.js'
import { CLAUDE_CODE_DECLARATION, CLAUDE_CODE_ENTRY, CLAUDE_CODE_GUI, CLAUDE_CODE_GUI_SCRIPT_PATH, CLAUDE_CODE_ICON, CLAUDE_CODE_SCRIPT_PATH } from '../integration/declaration.js'
import { CLAUDE_CODE_PACKET } from '../main/index.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const REACHES = ['XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'importScripts', 'fetch(', 'electron', 'node:', 'child_process']

let built: BuiltPacket | undefined
beforeAll(async () => { built = (await builtPackets(ROOT, { packets: [CLAUDE_CODE_PACKET], sites: [] }))[0] }, 120_000)

describe('the Claude Code package as a packet', () => {
  it('is not listed for a first start to add: the grant to run a program is asked of the person', () => {
    expect(PREINSTALLED_PACKETS).not.toContain(CLAUDE_CODE_PACKET)
    expect(originOf(CLAUDE_CODE_PACKET)).toBe('https://claude-code.orivon.eth')
  })

  it('builds into the files of a site that declares its one integration', async () => {
    const files = built?.files as ReadonlyMap<string, Uint8Array>
    expect([...files.keys()].sort()).toEqual([`/${CLAUDE_CODE_ENTRY}`, `/${CLAUDE_CODE_GUI}`, `/${CLAUDE_CODE_ICON}`, CLAUDE_CODE_SCRIPT_PATH, CLAUDE_CODE_GUI_SCRIPT_PATH, MANIFEST_PATH].sort())
    const read = await listedFiles(originOf(CLAUDE_CODE_PACKET), files)
    expect(read.ok).toBe(true)
    if (read.ok) expect(read.manifest.integrations).toEqual([CLAUDE_CODE_DECLARATION])
  })

  it('has page scripts that reach no network and nothing of Node or the browser', () => {
    for (const path of [CLAUDE_CODE_SCRIPT_PATH, CLAUDE_CODE_GUI_SCRIPT_PATH]) {
      const script = new TextDecoder().decode(built?.files.get(path))
      expect(script.length).toBeGreaterThan(500)
      for (const reach of REACHES) expect(script.includes(reach), `${path} names ${reach}`).toBe(false)
    }
  })
})
