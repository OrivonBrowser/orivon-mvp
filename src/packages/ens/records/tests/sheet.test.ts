// A change of a record made by the record page is signed on a sheet that names it: whoever asks, the Ethereum Crypto reads the call as the resolver's declared change, from what the browser told it.
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { createDeclarations, toldOf } from '../../../../main/wallet/crypto-told.js'
import { installed, ORIGIN, seeded } from '../../../../main/integrations/tests/support.js'
import { caip10For } from '../../../../trust/operation-subject.js'
import { dispatcher, hashOfCode, KEYS, nodeWith, PATH, transaction } from '../../../wallet/eth/told/tests/world.js'
import { createEthTold } from '../../../wallet/eth/told/rules.js'
import { nameCallHashOf } from '../../../wallet/eth/told/told-input.js'
import { ethFacts } from '../../../wallet/eth/facts.js'
import { ENS_CONTRACTS, ENS_DECLARATION, ENS_NAMESPACE } from '../../integration/declaration.js'
import { ENS_RECORDS_ID } from '../declaration.js'
import { setContenthashCall } from '../manager.js'

const RESOLVER = integrationPrincipal(ORIGIN, ENS_DECLARATION.id) ?? ''
const PAGE = integrationPrincipal(ORIGIN, ENS_RECORDS_ID) ?? ''
const [first] = ENS_CONTRACTS
const address = first?.address ?? ''
// The declared contract, with the hash of the code this test's chain holds in place of the deployed one.
const code = dispatcher(['setContenthash(bytes32,bytes)', 'contenthash(bytes32)'])
const contract = { ...(first as NonNullable<typeof first>), codeHash: hashOfCode(code) }

describe('the sheet of a change the record page makes', () => {
  it('reads the call as the resolver\'s declared change of the name, though the resolver did not ask', async () => {
    const declaration = { ...ENS_DECLARATION, contracts: [contract] }
    const declared = createDeclarations({ entries: () => seeded(installed(declaration, ENS_NAMESPACE)), revoked: () => false, answerer: () => RESOLVER })(
      [{ role: 'contract', id: caip10For({ chainId: 1, address }) ?? '' }], PAGE)
    const told = toldOf({ providers: [{ name: 'Attila', first: true, says: { level: 3 }, nameCalls: [nameCallHashOf(contract)] }], functions: [] }, declared, undefined)
    const payload = transaction(hexToBytes(setContenthashCall('garden.eth', '0xe501017200', 'node').data.slice(2)), { to: address })
    const facts = ethFacts(payload)
    const read = await createEthTold().told({
      request: { scheme: 'secp256k1-ecdsa', path: PATH, payloadType: 'eth-transaction', payload },
      keys: KEYS,
      about: { names: ['garden.eth'] },
      told,
      reading: { ok: true, facts, risk: 8 },
      use: nodeWith({ world: { [address]: { code } }, content: new Uint8Array() }).use
    })
    expect(read['names']).toEqual(['garden.eth'])
  })
})
