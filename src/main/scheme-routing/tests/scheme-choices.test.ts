import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { add, setState } from '../../../integrations/registry-edit.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { setLinkChoice, withAskEachTime } from '../../integrations/link-scheme-rows.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import { askEachTimeId, askEachTimeRow, systemRow, systemRowId } from '../../integrations/builtins/link-schemes.js'
import { linkChoiceCommands } from '../../integrations/link-choice-commands.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { SchemeChoices } from '../scheme-choices.js'

const APP = 'https://torrent.example'
const LOOPBACK = 'http://127.0.0.1:8080'
const dirs: string[] = []
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-scheme-choices-'))
  dirs.push(dir)
  return dir
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

/** A profile's registry with the rows of asking each time that every start gives the schemes the browser routes. */
function registryIn (dir: string): IntegrationsService {
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  service.seedBuiltIns(['magnet', 'bitcoin', 'nostr'].map(askEachTimeRow))
  return service
}
/** The rows of installed integrations the profile's file holds, none when it has not been written. */
const installedOnDisk = (dir: string): unknown[] => {
  try {
    return JSON.parse(readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8')).entries
  } catch {
    return []
  }
}
const rowsOf = (service: IntegrationsService, scheme: string): string[] => entriesOf(service.entries(), 'link-scheme', scheme).map((row) => `${row.builtIn ? 'built-in' : row.origin ?? ''}:${row.state}`)

describe('SchemeChoices in a private session', () => {
  it('asks each time until the person has chosen an app', () => {
    expect(new SchemeChoices(null).get('magnet')).toBeUndefined()
  })

  it('holds a choice in memory and forgets it', () => {
    const choices = new SchemeChoices(null)
    choices.set('magnet', APP)
    expect(choices.get('magnet')).toBe(APP)
    expect(choices.forget('magnet')).toBe(true)
    expect(choices.forget('magnet')).toBe(false)
    expect(new SchemeChoices(null).get('magnet')).toBeUndefined()
  })

  it('lists the schemes an app was chosen for', () => {
    const choices = new SchemeChoices(null)
    choices.set('magnet', APP)
    choices.set('bitcoin', APP)
    choices.set('mailto', 'https://mail.example')
    expect(choices.schemesOf(APP).sort()).toEqual(['bitcoin', 'magnet'])
  })

  it('refuses a scheme the browser never routes and an origin that is not canonical', () => {
    const choices = new SchemeChoices(null)
    choices.set('https', APP)
    choices.set('orivon', APP)
    choices.set('magnet', 'https://torrent.example/path')
    choices.set('magnet', 'not an origin')
    expect(choices.schemesOf(APP)).toEqual([])
    expect(choices.get('magnet')).toBeUndefined()
  })

  it('tells listeners when a choice changes', () => {
    const choices = new SchemeChoices(null)
    const heard = vi.fn()
    const stop = choices.onChange(heard)
    choices.set('magnet', APP)
    choices.set('magnet', APP)
    choices.forget('magnet')
    stop()
    choices.set('magnet', APP)
    expect(heard).toHaveBeenCalledTimes(2)
  })
})

describe('an installed link-scheme integration', () => {
  it('is added idle beside Ask each time, so it takes no link by arriving', () => {
    const service = registryIn(folder())
    const declaration = { type: 'link-scheme', id: 'mail', name: 'Mail', schemes: ['mailto'] } as const
    const result = service.change((rows) => {
      const asking = withAskEachTime(rows, 'mailto')
      return asking.ok ? add(asking.entries, { builtIn: false, origin: APP, declaration, declarationHash: declarationHashOf(declaration), key: 'mailto', installedAt: 1 }) : asking
    })
    expect(result.ok).toBe(true)
    expect(entriesOf(service.entries(), 'link-scheme', 'mailto').map((row) => `${row.name}:${row.state}`)).toEqual(['Ask each time:on', 'Mail:idle'])
    expect(new SchemeChoices(service).get('mailto')).toBeUndefined()
  })
})

describe('the choices of an app, apart from the integrations it installed', () => {
  const MAIL = { type: 'link-scheme', id: 'mail', name: 'Mail', schemes: ['mailto'] } as const
  /** A profile where the app at APP has an installed link-scheme integration for `mailto` and a plain choice for `magnet`. */
  function withInstalledMail () {
    const service = registryIn(folder())
    const installed = service.change((rows) => {
      const asking = withAskEachTime(rows, 'mailto')
      return asking.ok ? add(asking.entries, { builtIn: false, origin: APP, declaration: MAIL, declarationHash: declarationHashOf(MAIL), key: 'mailto', installedAt: 1 }) : asking
    })
    expect(installed.ok).toBe(true)
    const choices = new SchemeChoices(service)
    choices.set('mailto', APP)
    choices.set('magnet', APP)
    return { service, choices }
  }

  it('names only the schemes the browser remembered a choice for: an installed integration the person made active is not one', () => {
    const { choices } = withInstalledMail()
    expect(choices.schemesOf(APP).sort()).toEqual(['magnet', 'mailto'])
    expect(choices.choicesOf(APP)).toEqual(['magnet'])
  })

  it('forgets the remembered choice and leaves the installed integration installed and active', () => {
    const { service, choices } = withInstalledMail()
    for (const scheme of choices.choicesOf(APP)) choices.forget(scheme)
    expect(rowsOf(service, 'magnet')).toEqual(['built-in:on'])
    expect(rowsOf(service, 'mailto')).toEqual(['built-in:idle', `${APP}:on`])
    expect(choices.get('mailto')).toBe(APP)
  })

  it('names every scheme in a private session, where a choice is all there is', () => {
    const choices = new SchemeChoices(null)
    choices.set('magnet', APP)
    choices.set('bitcoin', APP)
    expect(choices.choicesOf(APP).sort()).toEqual(['bitcoin', 'magnet'])
  })
})

describe('a choice moved to another app', () => {
  it('leaves nothing of the first app behind once that app is forgotten, in memory and on disk', () => {
    const dir = folder()
    const service = registryIn(dir)
    const choices = new SchemeChoices(service)
    choices.set('magnet', APP)
    choices.set('magnet', 'https://other.example')
    for (const scheme of choices.schemesOf(APP)) choices.forget(scheme)
    expect(service.entries().some((row) => row.origin === APP)).toBe(false)
    expect(JSON.stringify(installedOnDisk(dir))).not.toContain(APP)
    expect(choices.get('magnet')).toBe('https://other.example')
  })
})

describe('SchemeChoices over the registry', () => {
  it('asks each time until the person has chosen an app', () => {
    const service = registryIn(folder())
    expect(new SchemeChoices(service).get('magnet')).toBeUndefined()
    expect(rowsOf(service, 'magnet')).toEqual(['built-in:on'])
  })

  it('makes the app the active row and leaves Ask each time idle beside it', () => {
    const service = registryIn(folder())
    new SchemeChoices(service).set('magnet', APP)
    expect(rowsOf(service, 'magnet')).toEqual(['built-in:idle', `${APP}:on`])
  })

  it('remembers a choice across a restart', () => {
    const dir = folder()
    new SchemeChoices(registryIn(dir)).set('magnet', APP)
    const after = registryIn(dir)
    expect(new SchemeChoices(after).get('magnet')).toBe(APP)
    expect(rowsOf(after, 'magnet')).toEqual(['built-in:idle', `${APP}:on`])
    expect(installedOnDisk(dir)).toHaveLength(1)
  })

  it('forgets a choice, says whether there was one, and leaves nothing of the app behind', () => {
    const dir = folder()
    const service = registryIn(dir)
    const choices = new SchemeChoices(service)
    choices.set('magnet', APP)
    expect(choices.forget('magnet')).toBe(true)
    expect(choices.forget('magnet')).toBe(false)
    expect(rowsOf(service, 'magnet')).toEqual(['built-in:on'])
    expect(new SchemeChoices(registryIn(dir)).get('magnet')).toBeUndefined()
  })

  it('lists the schemes an app was chosen for, in the order of Delete and of the site archive', () => {
    const choices = new SchemeChoices(registryIn(folder()))
    choices.set('magnet', APP)
    choices.set('bitcoin', APP)
    choices.set('mailto', 'https://mail.example')
    expect(choices.schemesOf(APP).sort()).toEqual(['bitcoin', 'magnet'])
    expect(choices.schemesOf('https://mail.example')).toEqual(['mailto'])
  })

  it('gives a scheme the browser does not list the row of asking each time as well', () => {
    const service = registryIn(folder())
    new SchemeChoices(service).set('mailto', APP)
    expect(rowsOf(service, 'mailto')).toEqual(['built-in:idle', `${APP}:on`])
  })

  it('refuses a scheme the browser never routes and an origin that is not canonical', () => {
    const service = registryIn(folder())
    const choices = new SchemeChoices(service)
    choices.set('https', APP)
    choices.set('orivon', APP)
    choices.set('magnet', 'https://torrent.example/path')
    choices.set('magnet', 'not an origin')
    expect(choices.schemesOf(APP)).toEqual([])
    expect(service.entries().some((row) => !row.builtIn)).toBe(false)
  })

  it('keeps a plain-http origin until the browser quits and out of the file', () => {
    const dir = folder()
    const choices = new SchemeChoices(registryIn(dir))
    choices.set('magnet', LOOPBACK)
    expect(choices.get('magnet')).toBe(LOOPBACK)
    expect(installedOnDisk(dir)).toEqual([])
    expect(new SchemeChoices(registryIn(dir)).get('magnet')).toBeUndefined()
  })

  it('tells listeners when a choice changes, and only then', () => {
    const service = registryIn(folder())
    const choices = new SchemeChoices(service)
    const heard = vi.fn()
    const stop = choices.onChange(heard)
    choices.set('magnet', APP)
    choices.set('magnet', APP)
    expect(heard).toHaveBeenCalledTimes(1)
    service.change((entries) => setState(entries, { id: askEachTimeId('bitcoin'), key: 'bitcoin' }, 'off'))
    expect(heard).toHaveBeenCalledTimes(1)
    choices.forget('magnet')
    expect(heard).toHaveBeenCalledTimes(2)
    service.change((entries) => setState(entries, { id: askEachTimeId('magnet'), key: 'magnet' }, 'on'))
    stop()
    choices.set('magnet', APP)
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('hears the person take the choice back in the registry, as the Integrations page does', () => {
    const service = registryIn(folder())
    const choices = new SchemeChoices(service)
    choices.set('magnet', APP)
    const heard = vi.fn()
    choices.onChange(heard)
    service.change((entries) => setState(entries, { id: askEachTimeId('magnet'), key: 'magnet' }, 'on'))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(choices.get('magnet')).toBeUndefined()
    expect(choices.schemesOf(APP)).toEqual([])
  })

  it('keeps no choice a registry that cannot be written refused', () => {
    const dir = folder()
    const service = registryIn(dir)
    const failed = vi.spyOn(console, 'error').mockImplementation(() => {})
    const choices = new SchemeChoices({ ...service, change: () => ({ ok: false, reason: 'not-saved' }) })
    choices.set('magnet', APP)
    expect(choices.get('magnet')).toBeUndefined()
    expect(failed).toHaveBeenCalled()
    failed.mockRestore()
  })

  it('answers the calls the site deletion and the site archive make: schemes of an origin, then forget each', () => {
    const service = registryIn(folder())
    const choices = new SchemeChoices(service)
    choices.set('magnet', APP)
    choices.set('bitcoin', APP)
    expect(choices.schemesOf(APP).sort()).toEqual(['bitcoin', 'magnet'])
    for (const scheme of choices.schemesOf(APP)) choices.forget(scheme)
    expect(choices.schemesOf(APP)).toEqual([])
    expect(service.entries().some((row) => row.origin === APP)).toBe(false)
  })
})

describe('a choice a private session remembers, and a later choice in its registry', () => {
  /** A profile that lets the system row into private windows, and the private session opened over it with the choices reading its registry. */
  function privateSession () {
    const dir = folder()
    const profile = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
    profile.seedBuiltIns([askEachTimeRow('magnet'), systemRow('magnet'), askEachTimeRow('nostr')])
    expect(profile.setPrivateWindows(systemRowId('magnet'), true).ok).toBe(true)
    const service = createIntegrationsService({ userData: dir, privateSession: true, log: () => {} })
    service.seedBuiltIns([askEachTimeRow('magnet'), systemRow('magnet'), askEachTimeRow('nostr')])
    const choices = new SchemeChoices(null, Date.now, service)
    const commands = linkChoiceCommands(service, () => false, (scheme) => { choices.supersede(scheme) })
    return { service, choices, press: (scheme: string, choice: 'ask' | 'system') => commands.handle({ type: 'setLinkChoice', scheme, choice }) }
  }

  it('gives way when the person chooses not to open through Orivon, the registry being the later word', () => {
    const { choices, press } = privateSession()
    choices.set('magnet', APP)
    choices.set('nostr', APP)
    expect(press('magnet', 'system')).toEqual({ ok: true })
    expect(choices.get('magnet')).toBeUndefined()
    expect(choices.get('nostr')).toBe(APP)
  })

  it('gives way when the person chooses Ask each time though the registry already said so, which changes no row', () => {
    const { service, choices, press } = privateSession()
    choices.set('magnet', APP)
    const before = JSON.stringify(service.entries())
    expect(press('magnet', 'ask')).toEqual({ ok: true })
    expect(JSON.stringify(service.entries())).toBe(before)
    expect(choices.get('magnet')).toBeUndefined()
    expect(choices.schemesOf(APP)).toEqual([])
  })

  it('gives way when any other control moves the active row of the scheme, and not when the change is none of the scheme\'s', () => {
    const { service, choices } = privateSession()
    choices.set('magnet', APP)
    expect(service.change((rows) => setState(rows, { id: askEachTimeId('nostr'), key: 'nostr' }, 'on')).ok).toBe(true)
    expect(choices.get('magnet')).toBe(APP)
    expect(service.change((rows) => setLinkChoice(rows, { scheme: 'magnet', choice: 'system' })).ok).toBe(true)
    expect(choices.get('magnet')).toBeUndefined()
  })

  it('keeps a choice the person made after the registry\'s, and tells listeners each time one ends', () => {
    const { choices, press } = privateSession()
    const heard = vi.fn()
    choices.onChange(heard)
    choices.set('magnet', APP)
    expect(press('magnet', 'system')).toEqual({ ok: true })
    choices.set('magnet', APP)
    expect(choices.get('magnet')).toBe(APP)
    expect(heard).toHaveBeenCalledTimes(3)
  })

  it('is not told of a choice the registry refused', () => {
    const { choices, press } = privateSession()
    choices.set('nostr', APP)
    expect(press('nostr', 'system')).toEqual({ ok: false, reason: 'private-session' })
    expect(choices.get('nostr')).toBe(APP)
  })
})
