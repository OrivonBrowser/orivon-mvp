// Sending what an Account signed, once. `refused` only when the node read the bytes and said no to them; anything that may have taken them is `unknown`, which is never treated as not sent.
import { hex } from '@scure/base'
import type { BtcNode } from './node.js'

export type Sent = 'sent' | 'refused' | 'unknown'

const RAW = /^(?:[0-9a-f]{2})+$/

export async function btcSend (node: BtcNode, raw: string): Promise<Sent> {
  if (!RAW.test(raw)) return 'refused'
  try {
    return typeof await node.broadcast(hex.decode(raw)) === 'string' ? 'sent' : 'unknown'
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === 'invalid' ? 'refused' : 'unknown'
  }
}
