// A change of a record made by the record page is signed on a sheet that names it: the browser reads the call as the resolver's declared call, whoever asks, and draws the page's own word on the name's
// other records nowhere under the resolver's name.
import { hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { createNameCalls } from '../../../../main/wallet/name-call-context.js'
import { installed, ORIGIN, seeded } from '../../../../main/integrations/tests/support.js'
import { nodeWith } from '../../../../main/wallet/tests/name-call-sheet-support.js'
import { ethPayload } from '../../../../wallet/sign-payloads/eth.js'
import { ENS_CONTRACTS, ENS_DECLARATION, ENS_NAMESPACE } from '../../integration/declaration.js'
import { setContenthashCall } from '../manager.js'
import { ENS_RECORDS_ID } from '../declaration.js'

const SIGNER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
const RESOLVER = integrationPrincipal(ORIGIN, ENS_DECLARATION.id) ?? ''
const PAGE = integrationPrincipal(ORIGIN, ENS_RECORDS_ID) ?? ''
const [first] = ENS_CONTRACTS

const payload = ethPayload('eth-transaction', hexToBytes(serializeTransaction({
  chainId: 1, type: 'eip1559', nonce: 7, gas: 100_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n,
  to: first?.address as `0x${string}`, data: setContenthashCall('garden.eth', '0xe501017200', 'node').data
}).slice(2)))

const calls = (): ReturnType<typeof createNameCalls> => createNameCalls({
  entries: () => seeded(installed(ENS_DECLARATION, ENS_NAMESPACE)), revoked: () => false, answerer: () => RESOLVER, chain: nodeWith().chain
})

describe('the sheet of a change the record page makes', () => {
  it('reads the call as the resolver\'s declared change of a record, though the resolver did not ask', () => {
    const start = calls().start({ payload, caller: PAGE, signer: SIGNER })
    expect(start).toMatchObject({ kind: 'candidate', candidate: { integrationId: ENS_DECLARATION.id, shape: 'set-record', signer: SIGNER } })
  })

  it('keeps the page\'s word on the other records from being drawn as the resolver\'s own', () => {
    const start = calls().start({ payload, caller: PAGE, signer: SIGNER, otherRecords: 'set' })
    expect(start?.kind === 'candidate' ? start.candidate.otherRecords : 'not a candidate').toBeUndefined()
  })
})
