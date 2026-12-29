// What core hands a Crypto's second reading must be what the Crypto reads: a declaration whose hash differs is dropped without a word.
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { readToldInput } from '../../../packages/wallet/eth/told/told-input.js'
import { describing, held } from '../../../packages/wallet/eth/told/tests/world.js'
import { caip10For } from '../../../trust/operation-subject.js'
import { readFunctions } from '../../../trust/operation-functions.js'
import { createDeclarations, toldOf } from '../crypto-told.js'

const contract = describing(held)
const row = { builtIn: false, declaration: { type: 'name-resolution', id: 'demo', contracts: [contract] }, key: contract.namespace, state: 'on', principal: 'integration:x', name: 'Demo' } as unknown as IntegrationEntry
const subject = { role: 'contract' as const, id: caip10For({ chainId: contract.chainId, address: contract.address }) ?? '' }
const FN = { selector: '0x4e71d92d', signature: 'claim()', params: [], does: 'Claims', note: 'Once', movesValue: false, grantsPower: false, extra: 1 }

describe('what core hands the Crypto', () => {
  it('is read back whole by the Ethereum Crypto: the declaration with its hash, and the provider\'s functions', () => {
    const declared = createDeclarations({ entries: () => [row], revoked: () => false, answerer: () => 'integration:x' })([subject], 'https://site.example')
    const listed = readFunctions([FN]).functions
    const told = toldOf({ providers: [{ name: 'Attila', says: { level: 3 } }], functions: [{ by: 'Attila', functions: listed }] } as unknown as Parameters<typeof toldOf>[0], declared, undefined)
    const read = readToldInput(told)
    expect(read.declared).toMatchObject([{ id: 'demo', answers: true, hash: declared[0]?.hash, entry: contract }])
    expect(read.providers[0]?.functions).toEqual(listed)
  })
})
