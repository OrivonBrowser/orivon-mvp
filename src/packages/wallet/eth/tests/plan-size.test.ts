// A storage plan at the largest size a plan has, from the call the browser makes of `prepare` to what it is answered: one call carries it, with the bytes beside the
// operation's text, and the answer fits the module's bounds.
import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { FakeChain } from '../../../ethfs/integration/library/tests/chain.test-helpers.js'
import { encodeUpload } from '../../../ethfs/integration/library/encoding.js'
import { planWrite } from '../../../ethfs/integration/library/write.js'
import { checkArgs, checkResult } from '../../../../standards/call-shape.js'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import { encodePlain, encodePlainParts } from '../../../../wallet/plain-wire.js'
import type { PlainValue } from '../../../../wallet/crypto.js'
import { MAX_PLAN_DATA_BYTES } from '../asks.js'
import { PATH, SCHEME, rulesOver } from './read-support.js'

const FROM = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'

describe('a plan of the largest size', () => {
  it('fits one call of prepare with its bytes beside the text, and is answered one transaction for each step', async () => {
    const upload = encodeUpload(new Uint8Array(randomBytes(690_000)), 'large.bin', { type: 'application/octet-stream' })
    const { transactions } = await planWrite(new FakeChain().reader(), { chainId: 1, filename: 'large.bin', content: upload.content, metadata: upload.metadata })
    const steps = transactions.map(({ to, data, gas }): Record<string, PlainValue> => ({ to, data, gas }))
    const size = transactions.reduce((sum, step) => sum + step.data.length, 0)
    expect(size).toBeGreaterThan(900_000)
    expect(size).toBeLessThanOrEqual(MAX_PLAN_DATA_BYTES)

    const operation = { name: 'sendPlan', args: [{ chainId: 1, steps }] }
    expect(encodePlain(operation, 262_144)).toBeNull()
    const written = encodePlainParts(operation, 262_144, 256)
    expect(written).not.toBeNull()
    const sent = ['ETH_0_1', written?.text, { path: PATH, scheme: SCHEME, address: FROM }, null, {}, written?.parts]
    const prepare = createOfficialRegistry().lookup('CRYPTO_RULES_0_2')?.functions['prepare']
    expect(prepare === undefined ? undefined : checkArgs(prepare, sent)).toMatchObject({ ok: true })

    const reply = await rulesOver((fn) => { if (fn === 'chainId') return 1; throw new Error(fn) })('prepare', ...sent)
    expect(reply).toMatchObject({ ok: true, kind: 'many' })
    expect(prepare === undefined ? undefined : checkResult(prepare, reply)).toMatchObject({ ok: true })
  })
})
