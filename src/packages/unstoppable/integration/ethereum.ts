// The second place an older name may be: Ethereum, read through the nodes the person ordered. A name that never moved to Polygon is only there.
import { bytesToHex, hexToBytes } from 'viem'
import type { IntegrationCallContext } from '../../../contracts/index.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import { ETHEREUM_CODE } from './declaration.js'
import { READERS, heldIn, recordsCall } from './evm.js'
import type { Held } from './records.js'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const unusable = (): ResolutionError => new ResolutionError('unavailable', 'your Ethereum nodes answered something Orivon cannot use')

/** What Ethereum's registries hold of `name`: its records, or null when nobody holds it there. No node to ask, or a read that fails, throws `unavailable`: neither says the name is nobody's. */
export async function readEthereum (context: IntegrationCallContext, name: string): Promise<Held | null> {
  const handle = await context.use(ETHEREUM_CODE) as Readonly<Record<string, ((...args: unknown[]) => Promise<unknown>) | undefined>> | null
  if (handle === null) throw new ResolutionError('unavailable', `${name} is not on Polygon, and there is no Ethereum node to look for it on Ethereum`)
  context.signal.throwIfAborted()
  let answer: unknown
  try {
    answer = await handle['call']?.({ to: READERS.ethereum, data: hexToBytes(recordsCall(name)) }, 'latest', { ccipRead: false })
  } catch (error) {
    throw new ResolutionError('unavailable', isObject(error) && typeof error['message'] === 'string' ? error['message'] : String(error))
  }
  const data = isObject(answer) ? answer['data'] : undefined
  if (!(data instanceof Uint8Array)) throw unusable()
  try {
    return heldIn(bytesToHex(data))
  } catch {
    throw unusable()
  }
}
