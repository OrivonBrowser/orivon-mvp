import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../module-format.js'
import { createStandardRegistry } from '../registry.js'
import { confirmedModuleJson } from './module-fixture.js'

const CODE = 'FIXTURE_PUBLISH_0_1'

describe('how a marked function\'s result says a refusal', () => {
  it('has none when the result is no object with a verdict choice', () => {
    const registry = createStandardRegistry([confirmedModuleJson() as StandardModule])
    expect(registry.confirmFor(CODE, 'announce', ['bafy-one'])?.refusal).toBeUndefined()
  })

  it('names the verdict words, the fields and the reasons of a result that has them', () => {
    const json = confirmedModuleJson() as Record<string, any>
    json.functions.announce.result = {
      kind: 'object',
      fields: { verdict: { kind: 'enum', values: ['ok', 'declined'] }, reason: { kind: 'enum', values: ['unavailable'] } },
      optional: ['reason']
    }
    const registry = createStandardRegistry([json as StandardModule])
    expect(registry.confirmFor(CODE, 'announce', ['bafy-one'])?.refusal).toEqual({ verdicts: ['ok', 'declined'], fields: ['verdict', 'reason'], reasons: ['unavailable'] })
  })
})
