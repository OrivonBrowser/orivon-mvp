// The browser's own sending as a test has it: the bytes go to the fake node of their coin, and what the node answers is what the send came to.
import { hexToBytes } from '@noble/hashes/utils.js'
import { BITCOIN_CODE } from '../../../../payments/assets.js'
import type { SendAnswer, SendSigned } from '../chain-port.js'
import { PortError } from '../ports.js'
import type { RigPorts } from './rig-nodes.js'

type Nodes = Pick<RigPorts, 'eth' | 'btc'>

const FAILED_SEND = { rejected: 'refused', unknown: 'unknown', unavailable: 'unsent' } as const

/** The answer a failed send is: a node says its failures as `PortError`, so any other error was thrown before one was reached. */
const sendFailure = (error: unknown): SendAnswer => error instanceof PortError ? FAILED_SEND[error.kind] : 'unsent'

export const sendOver = (portsFor: (payer: string) => Nodes): SendSigned => async ({ code, raw, payer }, signal) => {
  const { eth, btc } = portsFor(payer)
  return await (code === BITCOIN_CODE ? btc : eth).send(hexToBytes(raw), signal).then(() => 'sent' as const, sendFailure)
}
