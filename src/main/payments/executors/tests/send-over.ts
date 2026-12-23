// The browser's own sending as a test has it: the bytes go to the fake node of their coin, and what the node answers is what the send came to.
import { hexToBytes } from '@noble/hashes/utils.js'
import { BITCOIN_CODE } from '../../../../payments/assets.js'
import { sendFailure } from '../chain-port.js'
import type { SendSigned } from '../chain-port.js'
import type { PaymentPorts } from '../ports.js'

type Nodes = Pick<PaymentPorts, 'eth' | 'btc'>

export const sendOver = (portsFor: (payer: string) => Nodes): SendSigned => async ({ code, raw, payer }, signal) => {
  const { eth, btc } = portsFor(payer)
  return await (code === BITCOIN_CODE ? btc : eth).send(hexToBytes(raw), signal).then(() => 'sent' as const, sendFailure)
}
