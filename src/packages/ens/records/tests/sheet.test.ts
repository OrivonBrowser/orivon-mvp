// A change of a record made by the record page is signed on a sheet that names it: whoever asks, what the resolver declared of the contract is what the sheet is told.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { createDeclarations } from '../../../../main/wallet/crypto-told.js'
import { installed, ORIGIN, seeded } from '../../../../main/integrations/tests/support.js'
import { caip10For } from '../../../../trust/operation-subject.js'
import { ENS_CONTRACTS, ENS_DECLARATION, ENS_NAMESPACE } from '../../integration/declaration.js'
import { ENS_RECORDS_ID } from '../declaration.js'

const RESOLVER = integrationPrincipal(ORIGIN, ENS_DECLARATION.id) ?? ''
const PAGE = integrationPrincipal(ORIGIN, ENS_RECORDS_ID) ?? ''
const [first] = ENS_CONTRACTS

describe('the sheet of a change the record page makes', () => {
  it('is told what the resolver declared of the contract, though the resolver did not ask', () => {
    const declared = createDeclarations({ entries: () => seeded(installed(ENS_DECLARATION, ENS_NAMESPACE)), revoked: () => false, answerer: () => RESOLVER })
    const subject = caip10For({ chainId: 1, address: first?.address ?? '' }) ?? ''
    expect(declared([{ role: 'contract', id: subject }], PAGE)).toMatchObject([{ answers: true }])
  })
})
