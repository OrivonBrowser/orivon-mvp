import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../registry.js'
import type { StandardModule } from '../module-format.js'
import { validateModule } from '../validate-module.js'
import { sourcedModuleJson } from './module-fixture.js'

type Json = Record<string, any>

function errorsOf (mutate: (module: Json) => void): string {
  const module = sourcedModuleJson()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok, 'the module is refused').toBe(false)
  return result.ok ? '' : result.errors.join('\n')
}

describe('a mark whose check reads through the integration that answers: what the validator accepts', () => {
  it('accepts a source whose two functions sit in one browser-only group, and a listed function that publishes nothing to check', () => {
    expect(validateModule(sourcedModuleJson()).ok).toBe(true)
  })

  it('needs no address: what is published is named by the argument `by`', () => {
    const module = sourcedModuleJson()
    delete module.groups.publish.confirmEachCall.address
    expect(validateModule(module).ok).toBe(true)
  })

  it('accepts the check read through the browser\'s own reader as `true`, as before, and refuses it without an address', () => {
    const module = sourcedModuleJson()
    module.groups.publish.confirmEachCall = { functions: ['retarget'], address: 'reference', scan: true }
    expect(validateModule(module).ok).toBe(true)
    delete module.groups.publish.confirmEachCall.address
    expect(errorsOf((fixture) => { fixture.groups.publish.confirmEachCall = { functions: ['retarget'], scan: true } })).toContain('there is nothing to check without an `address`')
  })
})

describe('a mark whose check reads through the integration that answers: what the validator refuses', () => {
  it('a scan that is neither true nor an object that names `by`, `list` and `read`', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan = false })).toContain('confirmEachCall.scan: must be true or an object')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan = 'yes' })).toContain('confirmEachCall.scan: must be true or an object')
    expect(errorsOf((module) => { delete module.groups.publish.confirmEachCall.scan.read })).toContain('scan.read: required')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan.extra = 1 })).toContain('unknown field "extra"')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan.list = '__proto__' })).toContain('scan.list')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan.read = 'listing' })).toContain('`list` and `read` are two functions')
  })

  it('a function that is not there, and one that is in a group a site may call', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan.list = 'nothing' })).toContain('"nothing" is not a function of this module')
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.scan.read = 'retarget' })).toContain('"retarget" must be in a browser-only group')
    expect(errorsOf((module) => { delete module.groups.scan.browserOnly })).toContain('must be in a browser-only group')
  })

  it('two functions that are not in one group', () => {
    expect(errorsOf((module) => {
      module.groups.other = { ...module.groups.scan }
      module.functions.reading.group = 'other'
    })).toContain('`list` and `read` must be in one group')
  })

  it('functions that do not take exactly `by` and a `path`, as strings, in that order', () => {
    expect(errorsOf((module) => { module.functions.listing.args.reverse() })).toContain('must take exactly the arguments "uploadId" and "path", in that order')
    expect(errorsOf((module) => { module.functions.reading.args.pop() })).toContain('"reading" must take exactly the arguments')
    expect(errorsOf((module) => { module.functions.reading.args[1].type = { kind: 'integer', min: 0, max: 5 } })).toContain('both arguments of "reading" must be required strings')
    expect(errorsOf((module) => { module.functions.listing.args[1].optional = true })).toContain('both arguments of "listing" must be required strings')
  })

  it('functions that do not answer a list and bytes, and one that streams', () => {
    expect(errorsOf((module) => { module.functions.reading.result = { kind: 'string', maxLength: 5 } })).toContain('"reading" must answer bytes')
    expect(errorsOf((module) => { module.functions.listing.result = { kind: 'object', fields: { kind: { kind: 'boolean' } } } })).toContain('"listing" must answer an object with kind, entries, more')
    expect(errorsOf((module) => { module.functions.listing.result = { kind: 'stream', item: { kind: 'string', maxLength: 5 }, final: { kind: 'boolean' } } })).toContain('"listing" must answer an object')
  })

  it('an argument `by` that no listed function takes, and one that is optional or not a string', () => {
    expect(errorsOf((module) => { module.groups.publish.confirmEachCall.functions = ['retarget'] })).toContain('no listed function takes an argument named "uploadId"')
    expect(errorsOf((module) => { module.functions.upload.args[0].optional = true })).toContain('must be a required string')
    expect(errorsOf((module) => { module.functions.upload.args[0].type = { kind: 'integer', min: 0, max: 5 } })).toContain('must be a required string')
  })
})

describe('the flag lastingKeys on a group', () => {
  it('is accepted as true and refused as anything else', () => {
    const module = sourcedModuleJson()
    module.groups.publish.lastingKeys = true
    expect(validateModule(module).ok).toBe(true)
    expect(errorsOf((fixture) => { fixture.groups.publish.lastingKeys = false })).toContain('groups.publish.lastingKeys: must be true when present')
  })
})

describe('the registry says where the check reads what a marked call publishes', () => {
  const registry = createStandardRegistry([sourcedModuleJson() as unknown as StandardModule])

  it('gives the value the call named, the group that holds the two functions and their names', () => {
    expect(registry.confirmFor('FIXTURE_UPLOAD_0_1', 'upload', ['upload-1'])).toMatchObject({
      group: 'publish',
      address: undefined,
      scan: false,
      source: { by: 'upload-1', group: 'scan', list: 'listing', read: 'reading' }
    })
  })

  it('names no source for a listed function that takes no argument `by`: it publishes nothing to read', () => {
    const marked = registry.confirmFor('FIXTURE_UPLOAD_0_1', 'retarget', ['site', 'a'.repeat(64)])
    expect(marked).toMatchObject({ address: 'a'.repeat(64), scan: false })
    expect(marked).not.toHaveProperty('source')
  })

  it('is none for a function of the browser-only group: it is no call of the person to confirm', () => {
    expect(registry.confirmFor('FIXTURE_UPLOAD_0_1', 'listing', ['upload-1', ''])).toBeNull()
  })

  it('is the answer of the module the code resolves to, and a mark of `true` names no source', () => {
    const plain = createStandardRegistry([{ ...sourcedModuleJson(), groups: { ...sourcedModuleJson().groups, publish: { ...sourcedModuleJson().groups.publish, confirmEachCall: { functions: ['retarget'], address: 'reference', scan: true } } } } as unknown as StandardModule])
    const marked = plain.confirmFor('FIXTURE_UPLOAD_0_1', 'retarget', ['site', 'a'.repeat(64)])
    expect(marked).toMatchObject({ scan: true })
    expect(marked).not.toHaveProperty('source')
  })
})
