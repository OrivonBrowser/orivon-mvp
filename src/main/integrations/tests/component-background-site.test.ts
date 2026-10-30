// The committed background component's site (test/apps/integrations/component-background/) against the checks an install makes of it.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { componentBackgroundFiles, componentBackgroundIntegrations, componentBackgroundSiteFiles } from '../../../../test/apps/integrations/component-background/site.mjs'
import type { Integration } from '../../../contracts/index.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { validateModule } from '../../../standards/validate-module.js'

const ROOT = join(import.meta.dirname, '..', '..', '..', '..', 'test', 'apps', 'integrations', 'component-background')
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const site = componentBackgroundSiteFiles()
const declarations = componentBackgroundIntegrations() as unknown as Integration[]

describe('the background component\'s site', () => {
  it('is a manifest this build reads, with a standard and a component that asks for Background execution', () => {
    const manifest = JSON.parse(site['.well-known/orivon.json'] as string) as { integrations: unknown[] }
    expect(readIntegrations(manifest as unknown as Record<string, unknown>).ignored).toEqual([])
    expect(declarations.map((declaration) => declaration.type)).toEqual(['standard', 'crypto'])
    expect(declarations[1]).toMatchObject({ hosting: 'component', codes: ['TICK_0_1@component-background.eth'], module: 'logic/component-background.wasm', background: true })
  })

  it('lists every file it ships as an asset, so an install fetches the glue and each core module beside the module', () => {
    const manifest = JSON.parse(site['.well-known/orivon.json'] as string) as { assets: string[] }
    expect(manifest.assets.sort()).toEqual(Object.keys(componentBackgroundFiles()).sort())
  })

  it('lists in BUILD.md the SHA-256 of every file it ships', () => {
    const build = readFileSync(join(ROOT, 'BUILD.md'), 'utf8')
    const listed = Object.fromEntries([...build.matchAll(/^\| `([^`]+)`[^|]*\| `([0-9a-f]{64})` \|$/gm)].map((row) => [row[1], row[2]]))
    expect(Object.fromEntries(Object.entries(componentBackgroundFiles()).map(([path, bytes]) => [path, sha256(bytes)]))).toEqual(listed)
  })

  it('defines a crypto standard with one function that has no effect', () => {
    const result = validateModule(JSON.parse(readFileSync(join(ROOT, 'files', 'standards', 'tick-0-1.json'), 'utf8')))
    if (!result.ok) throw new Error(result.errors.join('; '))
    expect(result.module).toMatchObject({ code: 'TICK_0_1@component-background.eth', kind: 'crypto' })
    expect(Object.keys(result.module.functions)).toEqual(['ping'])
  })

  it('exports the background run the browser reads by name', () => {
    const glue = readFileSync(join(ROOT, 'files', 'logic', 'component-background.p2', 'component-background.js'), 'utf8')
    expect(glue).toContain('orivon:integration/background@0.1.0#run')
  })
})
