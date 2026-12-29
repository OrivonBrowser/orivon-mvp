import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { SchemeChoices } from '../../scheme-routing/scheme-choices.js'
import { choicesStep } from '../delete-plan.js'
import { deleteSiteData } from '../delete-site-data.js'

// A Delete of a site chosen for magnet: links, while builtins.json is a newer version's: the choice is a row of installed.json, which is readable, and
// forgetting it would have to record the built-in 'Ask each time' again, which the file cannot take.

const SITE = 'https://torrent.example'
const NEWER_CHOICES = JSON.stringify({ version: 2, entries: [] })
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function blockedProfile () {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-delete-choices-'))
  dirs.push(userData)
  const first = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  first.seedBuiltIns([askEachTimeRow('magnet')])
  new SchemeChoices(first).set('magnet', SITE)
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'builtins.json'), NEWER_CHOICES)
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  service.seedBuiltIns([askEachTimeRow('magnet')])
  return { service, choices: new SchemeChoices(service) }
}

describe('the Delete of a site chosen to open a kind of link, while builtins.json cannot be used', () => {
  it('says the choice stayed, in the words of the way out, and still forgets the devices, the route and the settings', async () => {
    const { service, choices } = blockedProfile()
    expect(service.blockedFiles()).toEqual(['builtins.json'])
    expect(choices.get('magnet')).toBe(SITE)
    const deps = { schemes: choices, forgetDevices: vi.fn(), forgetRoute: vi.fn(), resetSettings: vi.fn() }
    const report = await deleteSiteData({ refusals: [], steps: [choicesStep(deps)] }, SITE)
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('Orivon could not take back the links the site was chosen to open. The choice stays recorded: it does nothing while the site is not allowed, and applies again only if the site is allowed again. Orivon cannot use your choices for the built-in integrations')] })
    expect(JSON.stringify(report)).not.toContain('still opens them')
    expect(report.ok === false && report.later?.[0]).toContain('Integrations, Health says how')
    expect(choices.get('magnet')).toBe(SITE)
    expect(deps.forgetDevices).toHaveBeenCalledExactlyOnceWith(SITE)
    expect(deps.forgetRoute).toHaveBeenCalledExactlyOnceWith(SITE)
    expect(deps.resetSettings).toHaveBeenCalledExactlyOnceWith(SITE)
  })

  it('reports nothing of the kind when the lists can be used', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-delete-choices-'))
    dirs.push(userData)
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    service.seedBuiltIns([askEachTimeRow('magnet')])
    const choices = new SchemeChoices(service)
    choices.set('magnet', SITE)
    const deps = { schemes: choices, forgetDevices: vi.fn(), forgetRoute: vi.fn(), resetSettings: vi.fn() }
    expect(await deleteSiteData({ refusals: [], steps: [choicesStep(deps)] }, SITE)).toEqual({ ok: true, failed: [] })
    expect(choices.get('magnet')).toBeUndefined()
  })
})
