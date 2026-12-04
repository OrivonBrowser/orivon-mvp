// The servers a network node, a tunnel and data gathering reach, in a plan: a grant for each beside the type's own, whose words say how far the
// declaration reaches. The same rows a protocol's declaration draws.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { buildInstallPlan } from '../install-plan.js'
import type { InstallPlan } from '../install-plan.js'
import { manifestRead, planDeps } from './plan-support.js'
import { ORIGIN } from './support.js'

const STORAGE = 'api.example.org:443'
const needs = [{ server: STORAGE, optional: true, why: 'Reads the chain.' }, { server: 'index.example:443', why: 'Lists names.' }]

async function planOf (declaration: Integration): Promise<InstallPlan> {
  const result = await buildInstallPlan(planDeps(manifestRead([declaration])).deps, { hintedUrl: ORIGIN })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan
}

const TYPES: ReadonlyArray<readonly [string, string, (net?: typeof needs) => Integration]> = [
  ['network-node', 'Connects to the network on its own', (net) => ({ type: 'network-node', id: 'fix', name: 'Fix', codes: ['BTC_NET_0_1'], entry: 'index.html', ...(net === undefined ? {} : { net }) })],
  ['tunnel', 'Carries the traffic of the sites you send through it', (net) => ({ type: 'tunnel', id: 'fix', name: 'Fix', kinds: ['tcp'], entry: 'index.html', ...(net === undefined ? {} : { net }) })],
  ['data-gathering', 'Fetches the files of sites from the network on its own', (net) => ({ type: 'data-gathering', id: 'fix', name: 'Fix', records: ['arw'], entry: 'index.html', ...(net === undefined ? {} : { net }) })]
]

describe.each(TYPES)('the servers %s reaches, in a plan', (type, words, declare) => {
  it('asks the grant of the type alone, in the type\'s own words, while it names no list', async () => {
    const [item] = (await planOf(declare())).items
    expect(item?.grants).toEqual([expect.objectContaining({ id: type, words, optional: false })])
  })

  it('adds a grant for each server, naming it and carrying its why, and words the type\'s grant as reaching only those', async () => {
    const grants = (await planOf(declare(needs))).items[0]?.grants ?? []
    expect(grants.map((grant) => grant.id)).toEqual([type, `net:${STORAGE}`, 'net:index.example:443'])
    expect(grants[0]?.words).toBe(`${words}, only to the servers named below`)
    expect(grants[1]).toEqual({ id: `net:${STORAGE}`, risk: 5, words: `Connects to ${STORAGE}`, optional: true, startsOff: true, own: true, detail: 'Off until you turn it on. Fix says: "Reads the chain."' })
    expect(grants[2]).toEqual({ id: 'net:index.example:443', risk: 5, words: 'Connects to index.example:443', optional: false, own: true, detail: 'Fix says: "Lists names."' })
  })

  it('says that an empty list reaches no server, at the type\'s own risk', async () => {
    const own = (await planOf(declare())).items[0]?.grants[0]
    const closed = (await planOf(declare([]))).items[0]?.grants ?? []
    expect(closed).toHaveLength(1)
    expect(closed[0]).toMatchObject({ id: type, words: 'Reaches no server; answers through the codes it uses', risk: own?.risk })
  })
})
