import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseManifest } from '../../../loader/manifest/manifest.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { originOf } from '../../integrations/install-entry-points.js'
import { readSitePermissions } from '../site-permissions.js'

// test:changed reads resources/default-profile/
const SHIPPED = join(import.meta.dirname, '../../../../resources/default-profile')

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'site-permissions-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks() })

describe('the permissions the default profile gives', () => {
  const shipped = readSitePermissions(SHIPPED)

  it('go to one site, by the name it is served at', () => {
    expect(shipped.map(originOf)).toEqual(['https://search.orivon.eth'])
  })

  it('are capabilities a manifest may declare, and groups of standards this browser has', () => {
    const registry = createOfficialRegistry()
    for (const { address, capabilities, standards } of shipped) {
      const manifest = { orivonApiVersion: 0, id: 'org.example.listed', name: address, version: '1.0.0', entry: 'index.html', capabilities }
      const parsed = parseManifest(manifest)
      expect(parsed.ok ? parsed.manifest.capabilities : parsed.reason).toEqual(capabilities)
      for (const [code, groups] of Object.entries(standards)) {
        expect(registry.describe(code)?.groups.map((group) => group.id), code).toEqual(expect.arrayContaining([...groups]))
      }
    }
  })

  it('never reach the wallet, the disk or any address: each is a narrow right, named one by one', () => {
    for (const { capabilities, standards } of shipped) {
      expect(Object.keys(capabilities).sort()).toEqual(['id', 'install', 'net', 'trust'])
      expect(capabilities.net).toEqual({ https: { connect: ['search-api.orivonstack.com:443'] } })
      expect(standards).toEqual({ IPFS_0_3: ['read'], NAMES_0_1: ['resolve'], ETH_NET_0_1_READONLY: ['read'], LLM_0_1: ['respond'] })
    }
  })
})

describe('readSitePermissions', () => {
  it('gives no site anything when the file is missing, damaged or not a list of sites', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(readSitePermissions(dir)).toEqual([])
    for (const text of ['{', '[]', '{"version":2,"sites":[]}', '{"version":1,"sites":[{"address":"a.eth"}]}', '{"version":1,"sites":[{"address":"a.eth","capabilities":{},"standards":{"IPFS_0_3":"read"}}]}']) {
      writeFileSync(join(dir, 'site-permissions.json'), text)
      expect(readSitePermissions(dir), text).toEqual([])
    }
    expect(logged).toHaveBeenCalledTimes(6)
  })
})
