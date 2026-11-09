// The ENS resolver a host registers while the light client is off: it asks the person's nodes when there are any, and says why none can answer when there are not.

import { describe, expect, it } from 'vitest'
import type { StepReport } from '../../resolution/progress.js'
import type { NameResolver } from '../../resolution/providers.js'
import { ensOrOff, offResolver } from '../protocols.js'

const resolver = (id: string, seen: (StepReport | undefined)[]): NameResolver => ({ id, namespaces: ['.eth'], resolve: async (_name, _signal, report) => { seen.push(report); return [] } })

describe('ensOrOff', () => {
  it('goes by ENS, answers from the nodes while there are any, and from the resolver that says why not otherwise', async () => {
    let nodes = true
    const seen: (StepReport | undefined)[] = []
    const either = ensOrOff(resolver('over', seen), offResolver('no node'), () => nodes)
    expect(either).toMatchObject({ id: 'ens', title: 'ENS', namespaces: ['.eth'] })
    await expect(either.resolve('a.eth')).resolves.toEqual([])
    nodes = false
    await expect(either.resolve('a.eth')).rejects.toMatchObject({ failure: 'unavailable', message: 'no node' })
    expect(seen).toHaveLength(1)
  })

  it('hands whichever resolver answers the report of its step', async () => {
    const seen: (StepReport | undefined)[] = []
    const report: StepReport = () => {}
    const either = ensOrOff(resolver('over', seen), resolver('off', seen), () => true)
    await either.resolve('a.eth', undefined, report)
    const none = ensOrOff(resolver('over', seen), resolver('off', seen), () => false)
    await none.resolve('a.eth', undefined, report)
    expect(seen).toEqual([report, report])
  })
})
