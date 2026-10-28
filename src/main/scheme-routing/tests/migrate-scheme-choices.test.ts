import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { migrateSchemeChoices, openSchemeChoices, parseSchemeChoices } from '../migrate-scheme-choices.js'

const APP = 'https://torrent.example'
const MAIL = 'https://mail.example'
const dirs: string[] = []
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-migrate-schemes-'))
  dirs.push(dir)
  return dir
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const registryIn = (dir: string): IntegrationsService => {
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  service.seedBuiltIns(['magnet', 'bitcoin', 'nostr'].map(askEachTimeRow))
  return service
}
const writeChoices = (dir: string, schemes: Record<string, string>): string => {
  const path = join(dir, 'scheme-handlers.json')
  writeFileSync(path, JSON.stringify({ version: 1, schemes }))
  return path
}

describe('migrateSchemeChoices', () => {
  it('moves each chosen app into the registry and keeps the file beside itself', () => {
    const dir = folder()
    const path = writeChoices(dir, { magnet: APP, bitcoin: APP, mailto: MAIL })
    const service = registryIn(dir)
    expect(migrateSchemeChoices(path, service)).toBe(3)
    const choices = openSchemeChoices(dir, false, service)
    expect([choices.get('magnet'), choices.get('bitcoin'), choices.get('mailto'), choices.get('nostr')]).toEqual([APP, APP, MAIL, undefined])
    expect(existsSync(path)).toBe(false)
    expect(JSON.parse(readFileSync(`${path}.bak`, 'utf8'))).toEqual({ version: 1, schemes: { magnet: APP, bitcoin: APP, mailto: MAIL } })
  })

  it('keeps the choices through a restart of the registry', () => {
    const dir = folder()
    migrateSchemeChoices(writeChoices(dir, { magnet: APP }), registryIn(dir))
    expect(openSchemeChoices(dir, false, registryIn(dir)).get('magnet')).toBe(APP)
  })

  it('does nothing when there is no file, and moves the file once', () => {
    const dir = folder()
    const service = registryIn(dir)
    expect(migrateSchemeChoices(join(dir, 'scheme-handlers.json'), service)).toBe(0)
    const path = writeChoices(dir, { magnet: APP })
    expect(migrateSchemeChoices(path, service)).toBe(1)
    expect(migrateSchemeChoices(path, service)).toBe(0)
    expect(service.entries().filter((row) => !row.builtIn)).toHaveLength(1)
  })

  it('replaces the copy of an earlier move, as only the last version is kept', () => {
    const dir = folder()
    const service = registryIn(dir)
    migrateSchemeChoices(writeChoices(dir, { magnet: APP }), service)
    migrateSchemeChoices(writeChoices(dir, { magnet: MAIL }), service)
    expect(JSON.parse(readFileSync(join(dir, 'scheme-handlers.json.bak'), 'utf8')).schemes).toEqual({ magnet: MAIL })
    expect(openSchemeChoices(dir, false, service).get('magnet')).toBe(MAIL)
  })

  it('moves what a file holds that a hand edit left, and sets aside a file with nothing usable in it', () => {
    const dir = folder()
    const path = join(dir, 'scheme-handlers.json')
    writeFileSync(path, '{')
    const service = registryIn(dir)
    expect(migrateSchemeChoices(path, service)).toBe(0)
    expect(existsSync(`${path}.bak`)).toBe(true)
    expect(service.entries().filter((row) => !row.builtIn)).toEqual([])
  })

  it('leaves the file where it is when the registry cannot keep the choices, to try again at the next start', () => {
    const dir = folder()
    const path = writeChoices(dir, { magnet: APP })
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
    const service = registryIn(dir)
    expect(migrateSchemeChoices(path, { ...service, change: () => ({ ok: false, reason: 'not-saved' }) })).toBe(0)
    expect(existsSync(path)).toBe(true)
    expect(existsSync(`${path}.bak`)).toBe(false)
    failed.mockRestore()
  })
})

describe('openSchemeChoices', () => {
  it('holds the choices of a private session in memory and leaves the file of the profile alone', () => {
    const dir = folder()
    const path = writeChoices(dir, { magnet: APP })
    const choices = openSchemeChoices(dir, true, registryIn(dir))
    expect(choices.get('magnet')).toBeUndefined()
    choices.set('magnet', MAIL)
    expect(choices.get('magnet')).toBe(MAIL)
    expect(existsSync(path)).toBe(true)
  })

  it('falls back to memory, saying so, while no registry is up', () => {
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
    const choices = openSchemeChoices(folder(), false, undefined)
    choices.set('magnet', APP)
    expect(choices.get('magnet')).toBe(APP)
    expect(failed).toHaveBeenCalled()
    failed.mockRestore()
  })
})

describe('parseSchemeChoices', () => {
  it('starts empty on anything it does not recognise', () => {
    for (const raw of ['', 'not json', '[]', 'null', '{"version":2,"schemes":{"magnet":"https://a.example"}}', '{"version":1,"schemes":[]}']) {
      expect(parseSchemeChoices(raw).size, raw).toBe(0)
    }
  })

  it('keeps only entries whose scheme may be routed and whose origin is exact', () => {
    const raw = JSON.stringify({ version: 1, schemes: { magnet: APP, https: APP, orivon: APP, Bitcoin: APP, mailto: 'https://mail.example/inbox', tel: 7 } })
    expect([...parseSchemeChoices(raw)]).toEqual([['magnet', APP]])
  })
})
