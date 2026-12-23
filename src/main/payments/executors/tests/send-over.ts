// The browser's own sending as a test has it: the bytes go to the fake node of their coin, and what the node answers is what the send came to.
import { hexToBytes } from '@noble/hashes/utils.js'
import { BITCOIN_CODE } from '../../../../payments/assets.js'
import { sendFailure } from '../chain-port.js'
import type { SendSigned } from '../chain-port.js'
import type { PaymentPorts } from '../ports.js'

type Nodes = Pick<PaymentPorts, 'eth' | 'btc'>

/** A Bitcoin node that was asked and did not take the bytes may have passed them on, so that is a send of unknown outcome. */
export const sendOver = (portsFor: (payer: string) => Nodes): SendSigned => async ({ code, raw, payer }, signal) => {
  const { eth, btc } = portsFor(payer)
  if (code !== BITCOIN_CODE) return await eth.send(hexToBytes(raw), signal).then(() => 'sent' as const, sendFailure)
  return await btc.send(hexToBytes(raw), signal).then(() => 'sent' as const, (error: unknown) => sendFailure(error) === 'refused' ? 'refused' as const : 'unknown' as const)
}
