import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext, IntegrationFunction, OrivonIntegrationHost } from '../integration-host.js'
import type { UseOptions } from '../standards.js'

// What an integration says beside the answer it gives. These fail to compile when a member stops allowing the call a function makes with it.
const proves: IntegrationFunction = (context) => {
  context.prove()
  context.prove(21_234_567)
  return null
}

/** What a function may read of the proof its caller asked for: one of the two spellings of `UseOptions.proof`, or no member at all. */
const asked: IntegrationFunction = (context) => {
  const proof: 'with' | 'only' | undefined = context.proof
  return proof === 'with' ? 'more than can be proven' : proof === 'only' ? 'what is proven' : 'what is proven, as before'
}

const fails = (host: OrivonIntegrationHost): Error => host.unavailable('the transaction is not in a block this browser has checked yet')

const WITH: UseOptions = { proof: 'with' }
const ONLY: UseOptions = { groups: ['read'], proof: 'only' }
// @ts-expect-error a proof option is one of 'with' and 'only'
const NEITHER: UseOptions = { proof: 'always' }

const WIT = readFileSync(join(import.meta.dirname, '../../../resources/wit/orivon-integration.wit'), 'utf8')

/** What a function may read of the id of the site it serves: text, or no member at all. */
const readsSiteId: IntegrationFunction = (context) => {
  const id: string | undefined = context.siteId
  return id === undefined ? 'a call that was handed no site id' : id.length
}

// These fail to compile when the site id stops being a member a context may leave out, or stops being text.
const LEFT_OUT: Pick<IntegrationCallContext, 'siteId'> = {}
const NAMED: Pick<IntegrationCallContext, 'siteId'> = { siteId: 'id-a' }
// @ts-expect-error a site id is text, never a number
const NUMBERED: Pick<IntegrationCallContext, 'siteId'> = { siteId: 7 }

/** A handler that registered with two arguments keeps compiling, and one that takes the site ids of a Delete is accepted. */
const forgetsTwo = (host: OrivonIntegrationHost): void => { host.onForget((partitions, cleared) => { void [partitions.length, cleared] }) }
const forgetsWithIds = (host: OrivonIntegrationHost): void => { host.onForget(async (_partitions, _cleared, siteIds: readonly string[]) => { await Promise.resolve(siteIds.length) }) }

describe('what an integration says beside its answer', () => {
  it('is a call the context and the host accept, and an option a use accepts', () => {
    expect(typeof proves).toBe('function')
    expect(typeof fails).toBe('function')
    expect(typeof asked).toBe('function')
    expect([WITH.proof, ONLY.proof, NEITHER.proof]).toEqual(['with', 'only', 'always'])
  })

  it('reaches a component as the `answer` interface, which the world imports beside `progress`', () => {
    const answer = /interface answer \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(answer).toContain('prove: func(serving: u64, block: option<u64>);')
    expect(answer).toContain('unavailable: func(serving: u64, words: string);')
    const world = /world integration \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(world).toMatch(/import progress;\s+import answer;/)
  })

  it('tells a component what its caller asked of the proof, in the spellings of `UseOptions.proof`', () => {
    const types = /interface types \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(/enum proof-ask \{\s*%with,\s*only,\s*\}/.test(types)).toBe(true)
    expect(/record call-context \{[^}]*proof: option<proof-ask>,/.test(types)).toBe(true)
  })

  it('tells a component the site space a call serves and lets it hear of the spaces retired', () => {
    const types = /interface types \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(/record call-context \{[^}]*partition: option<string>,/.test(types)).toBe(true)
    expect(/interface forgetting \{\s*forget: func\(partitions: list<string>\);\s*\}/.test(WIT)).toBe(true)
    expect(/world integration-with-forgetting \{\s*include integration;\s*export forgetting;\s*\}/.test(WIT)).toBe(true)
  })

  it('hands a function the id of the site it serves as optional text, and a Delete the ids it ended as a third argument', () => {
    expect(typeof readsSiteId).toBe('function')
    expect([LEFT_OUT.siteId, NAMED.siteId, typeof NUMBERED.siteId]).toEqual([undefined, 'id-a', 'number'])
    expect([typeof forgetsTwo, typeof forgetsWithIds]).toEqual(['function', 'function'])
  })

  it('tells a component the site id of a call as an optional text beside the partition, and adds no export that would break a built component', () => {
    const types = /interface types \{([\s\S]*?)\n\}/.exec(WIT)?.[1] ?? ''
    expect(/record call-context \{[^}]*partition: option<string>,\s*site-id: option<string>,/.test(types)).toBe(true)
    expect(/interface forgetting \{\s*forget: func\(partitions: list<string>\);\s*\}/.test(WIT)).toBe(true)
  })

  it('lets a component hear a clear through an export of its own, and leaves `forgetting` as built components have it', () => {
    expect(/interface clearing \{\s*clear: func\(\);\s*\}/.test(WIT)).toBe(true)
    expect(/world integration-with-clearing \{\s*include integration-with-forgetting;\s*export clearing;\s*\}/.test(WIT)).toBe(true)
    expect(/interface forgetting \{\s*forget: func\(partitions: list<string>\);\s*\}/.test(WIT)).toBe(true)
  })

  it('says which stamps a component without the clear export is told, and which hosts are not told of a Clear at all', () => {
    const flat = WIT.replace(/\n\/\/\/ /g, ' ')
    expect(flat).toContain('is told every stamp it was handed that the browser still holds a record of')
    expect(flat).toContain('told the clear alone')
    expect(flat).not.toContain('every stamp the browser holds a record of')
    const contract = readFileSync(join(import.meta.dirname, '..', 'integration-host.ts'), 'utf8').replace(/\n\s*\* /g, ' ')
    expect(contract).toContain('neither is an integration the browser evicted from its record')
    expect(contract).toContain('failed to write down')
    expect(contract).toContain('whose remaining ones were all retired')
  })
})
