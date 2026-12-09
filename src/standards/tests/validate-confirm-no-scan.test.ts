import { describe, expect, it } from 'vitest'
import { validateModule } from '../validate-module.js'
import { confirmedModuleJson } from './module-fixture.js'

describe('a group marked confirmEachCall names no check of what it publishes', () => {
  it('is refused when the mark asks for one: what a call publishes is the answering integration\'s to check, never the browser\'s', () => {
    for (const scan of [true, false, { by: 'cid', list: 'a', read: 'b' }]) {
      const module = confirmedModuleJson()
      module.groups.publish.confirmEachCall.scan = scan
      const result = validateModule(module)
      expect(result.ok, JSON.stringify(scan)).toBe(false)
      expect(result.ok ? '' : result.errors.join('\n')).toContain('unknown field "scan"')
    }
  })

  it('is accepted without it, with or without an address', () => {
    expect(validateModule(confirmedModuleJson()).ok).toBe(true)
    const module = confirmedModuleJson()
    delete module.groups.publish.confirmEachCall.address
    expect(validateModule(module).ok).toBe(true)
  })
})
