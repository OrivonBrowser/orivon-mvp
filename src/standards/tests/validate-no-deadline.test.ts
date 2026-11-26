import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { validateModule } from '../validate-module.js'
import { moduleJson, streamModuleJson } from './module-fixture.js'

type Json = Record<string, any>

function errorsOf (mutate: (module: Json) => void, base: () => Json = moduleJson): string {
  const module = base()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok).toBe(false)
  return result.ok ? '' : result.errors.join('\n')
}

describe('validateModule: a function with no deadline', () => {
  it('lets a function whose effect is account leave the deadline out', () => {
    const module = moduleJson()
    module.functions.broadcastTransaction.effect = 'account'
    delete module.functions.broadcastTransaction.deadlineMs
    expect(validateModule(module).ok).toBe(true)
  })

  it('refuses a missing deadline on every other effect, naming the function', () => {
    for (const effect of ['none', 'local', 'network']) {
      const refused = errorsOf((m) => { m.functions.broadcastTransaction.effect = effect; delete m.functions.broadcastTransaction.deadlineMs })
      expect(refused).toContain('functions.broadcastTransaction.deadlineMs')
    }
  })

  it('still bounds a deadline that is present, whatever the effect', () => {
    const present = (deadlineMs: unknown) => (m: Json): void => { m.functions.broadcastTransaction.effect = 'account'; m.functions.broadcastTransaction.deadlineMs = deadlineMs }
    expect(errorsOf(present(0))).toContain('functions.broadcastTransaction.deadlineMs')
    expect(errorsOf(present(10.5))).toContain('functions.broadcastTransaction.deadlineMs')
    expect(errorsOf(present(USE_LIMITS.maxCallMs + 1))).toContain('functions.broadcastTransaction.deadlineMs')
    expect(errorsOf(present(undefined))).toContain('functions.broadcastTransaction.deadlineMs')
    const module = moduleJson()
    module.functions.broadcastTransaction.effect = 'account'
    module.functions.broadcastTransaction.deadlineMs = USE_LIMITS.maxCallMs
    expect(validateModule(module).ok).toBe(true)
  })

  it('never lets a function that streams its result leave it out: the wait for an item is always bounded', () => {
    const refused = errorsOf((m) => { m.functions.watchBlocks.effect = 'account'; delete m.functions.watchBlocks.deadlineMs }, streamModuleJson)
    expect(refused).toContain('functions.watchBlocks.deadlineMs')
  })
})
