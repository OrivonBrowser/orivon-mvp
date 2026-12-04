import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { IntegrationFunction, OrivonIntegrationHost } from '../integration-host.js'
import type { UseOptions } from '../standards.js'

// What an integration says beside the answer it gives. These fail to compile when a member stops allowing the call a function makes with it.
const proves: IntegrationFunction = (context) => {
  context.prove()
  context.prove(21_234_567)
  return null
}

const fails = (host: OrivonIntegrationHost): Error => host.unavailable('the transaction is not in a block this browser has checked yet')

const WITH: UseOptions = { proof: 'with' }
const ONLY: UseOptions = { groups: ['read'], proof: 'only' }
// @ts-expect-error a proof option is one of 'with' and 'only'
const NEITHER: UseOptions = { proof: 'always' }

const WIT = readFileSync(join(import.meta.dirname, '../../../resources/wit/orivon-integration.wit'), 'utf8')

describe('what an integration says beside its answer', () => {
  it('is a call the context and the host accept, and an option a use accepts', () => {
    expect(typeof proves).toBe('function')
    expect(typeof fails).toBe('function')
    expect([WITH.proof, ONLY.proof, NEITHER.proof]).toEqual(['with', 'only', 'always'])
  })

  it('reaches a component as the `answer` interface, which the world imports beside `progress`', () => {
    const answer = /interface answer \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(answer).toContain('prove: func(serving: u64, block: option<u64>);')
    expect(answer).toContain('unavailable: func(serving: u64, words: string);')
    const world = /world integration \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(world).toMatch(/import progress;\s+import answer;/)
  })
})
