import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Manifest } from '../../../contracts/index.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { fakeTab } from '../../sessions/tests/fake-tab.js'
import { createAppDirectory } from '../app-directory.js'
import { OpenUrlQueue } from '../open-url-queue.js'
import { SchemeChoices } from '../scheme-choices.js'
import { createSchemeRouting } from '../scheme-routing.js'

// The app a page asks to make the default for a kind of link, and the one the person ticked "Always" for, while builtins.json cannot be used:
// a choice row of a kept address would have to be recorded, and the file takes no write.

const TORRENT = 'https://torrent.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function rig () {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-scheme-blocked-'))
  dirs.push(userData)
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'builtins.json'), JSON.stringify({ version: 2, entries: [] }))
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  service.seedBuiltIns([askEachTimeRow('magnet')])
  const choices = new SchemeChoices(service)
  const manifest = { orivonApiVersion: 0, id: 'x.y', name: 'Torrents', version: '1.0.0', entry: 'index.html', capabilities: { protocols: ['magnet'] } } as Manifest
  const app: Pick<Broker['app'], 'registeredOriginsSync' | 'hasGrantsSync' | 'manifest'> = { registeredOriginsSync: () => [TORRENT], hasGrantsSync: () => true, manifest: async () => manifest }
  const confirmDefault = vi.fn(async () => true)
  const tell = vi.fn(async (_tab: unknown, _words: string) => {})
  const takeActivation = vi.fn(() => true)
  const { routing, host } = createSchemeRouting({ apps: createAppDirectory(() => ({ app })), choices, queue: new OpenUrlQueue(), chooseApp: async () => ({ kind: 'cancel' as const }), confirmDefault, showApp: vi.fn(), takeActivation, tell })
  return { service, choices, routing, host, confirmDefault, takeActivation, tell }
}

describe('an app made the default for a kind of link while builtins.json cannot be used', () => {
  it('is not offered to the person: the question is not asked, and the page is told in the tab why', async () => {
    const { service, choices, host, confirmDefault, tell } = rig()
    expect(service.blockedFiles()).toEqual(['builtins.json'])
    const tab = fakeTab()
    expect(await host.requestHandler(TORRENT, 'magnet', { contents: () => tab })).toBe(false)
    expect(confirmDefault).not.toHaveBeenCalled()
    expect(tell).toHaveBeenCalledExactlyOnceWith(tab, expect.stringMatching(/^Orivon could not keep that app as the one for magnet links, so it asks again next time\. Orivon cannot use your choices for the built-in integrations/))
    expect(choices.get('magnet')).toBeUndefined()
  })

  it('tells the page nothing in the tab without a click or key press the browser saw there', async () => {
    const { host, takeActivation, tell } = rig()
    takeActivation.mockReturnValue(false)
    expect(await host.requestHandler(TORRENT, 'magnet', { contents: () => fakeTab() })).toBe(false)
    expect(tell).not.toHaveBeenCalled()
  })

  it('gives the words of the refusal back to a person who ticked Always, and keeps nothing', () => {
    const { choices, routing } = rig()
    expect(routing.remember('magnet', TORRENT)).toMatch(/^Orivon could not keep that app as the one for magnet links, so it asks again next time\. Orivon cannot use your choices for the built-in integrations/)
    expect(choices.get('magnet')).toBeUndefined()
  })
})
