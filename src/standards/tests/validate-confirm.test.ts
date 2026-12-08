import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../registry.js'
import type { StandardModule } from '../module-format.js'
import { validateModule } from '../validate-module.js'
import { confirmedModuleJson } from './module-fixture.js'

type Json = Record<string, any>

function errorsOf (mutate: (module: Json) => void): string {
  const module = confirmedModuleJson()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok, 'the module is refused').toBe(false)
  return result.ok ? '' : result.errors.join('\n')
}

describe('a group marked confirmEachCall: what the validator accepts', () => {
  it('accepts a group that lists a function, names its address and asks for the check', () => {
    expect(validateModule(confirmedModuleJson()).ok).toBe(true)
  })

  it('accepts a mark that names no address, and one that lists several functions of its group', () => {
    const module = confirmedModuleJson()
    module.groups.publish.confirmEachCall = { functions: ['announce', 'listed'] }
    expect(validateModule(module).ok).toBe(true)
  })

  it('accepts a group the core answers too: the core confirms what it answers itself', () => {
    const module = confirmedModuleJson()
    module.groups.publish.coreAnswered = true
    expect(validateModule(module).ok).toBe(true)
  })
})

describe('a group marked confirmEachCall: what the validator refuses', () => {
  it('a mark with a field it does not know, no functions, a function twice or too many', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.price = 1 })).toContain('unknown field "price"')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = [] })).toContain('groups.publish.confirmEachCall.functions')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = ['announce', 'announce'] })).toContain('names a function twice')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9'] })).toContain('groups.publish.confirmEachCall.functions')
  })

  it('a function name that is no usable name, and a function the group does not hold', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = ['__proto__'] })).toContain('functions[0]')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = ['missing'] })).toContain('"missing" is not a function of the group "publish"')
  })

  it('a function of another group of the module', () => {
    const module = confirmedModuleJson()
    module.groups.other = { words: 'Read', risk: 2, section: 'read', learns: 'nothing', privacy: 'nothing' }
    module.functions.listed.group = 'other'
    module.groups.publish.confirmEachCall.functions = ['announce', 'listed']
    const result = validateModule(module)
    expect(result.ok ? '' : result.errors.join('\n')).toContain('"listed" is not a function of the group "publish"')
  })

  it('a function that streams its result, which has no one moment to ask before', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = ['announce', 'watch'] })).toContain('"watch" streams its result')
  })

  it('an address no listed function takes, and one that is not a string', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.address = 'folder' })).toContain('no listed function takes an argument named "folder"')
    expect(errorsOf((module) => { module.functions.announce.args[0].type = { kind: 'bytes', maxBytes: 32 } })).toContain('must be a string')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.address = '__proto__' })).toContain('confirmEachCall.address')
  })

  it('a check with no address to check, and a check that is not the literal true', () => {
    expect(errorsOf((module) => { delete module.groups.publish.confirmEachCall.address })).toContain('there is nothing to check without an `address`')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan = false })).toContain('confirmEachCall.scan: must be true')
  })

  it('a group of a section that confirms every call on a sheet of its own, and a browser-only group', () => {
    expect(errorsOf((module) => { module.groups.publish.section = 'payments' })).toContain('confirms every call on a sheet of its own')
    expect(errorsOf((module) => { module.groups.publish.browserOnly = true })).toContain('a browser-only group is called by the browser')
  })
})

describe('the registry says what a call of a marked function is confirmed with', () => {
  const registry = createStandardRegistry([confirmedModuleJson() as unknown as StandardModule])

  it('gives the words of the group, the address the call named and that it is checked', () => {
    expect(registry.confirmFor('FIXTURE_PUBLISH_0_1', 'announce', ['bafy-folder'])).toEqual({
      moduleCode: 'FIXTURE_PUBLISH_0_1',
      title: 'Fixture publishing',
      group: 'publish',
      words: 'Publish files from this computer',
      learns: 'which folders the site announces',
      privacy: 'that this computer serves these files',
      risk: 6,
      address: 'bafy-folder',
      scan: true
    })
  })

  it('is none for a function of the group the mark does not list, and for one nothing defines', () => {
    expect(registry.confirmFor('FIXTURE_PUBLISH_0_1', 'listed', [])).toBeNull()
    expect(registry.confirmFor('FIXTURE_PUBLISH_0_1', 'nothing', [])).toBeNull()
    expect(registry.confirmFor('NOTHING_0_1', 'announce', ['x'])).toBeNull()
  })

  it('has no address, and so no check, when the call gave none', () => {
    expect(registry.confirmFor('FIXTURE_PUBLISH_0_1', 'announce', [])).toMatchObject({ address: undefined, scan: false })
  })
})
