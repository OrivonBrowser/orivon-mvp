import { unpackDatagrams } from '../../../../shared/datagram-batch.js'
import type { DatagramsMessage } from '../../../../shared/datagram-batch.js'
import type { BrokerToRendererMessage } from '../../../../contracts/index.js'

/** A message as the page hears it: a batch is the `datagram` messages it stands for. */
export function oneByOne<M extends { readonly kind: string }> (message: M | DatagramsMessage): BrokerToRendererMessage[] {
  if (message.kind !== 'datagrams') return [message as unknown as BrokerToRendererMessage]
  const batch = message as DatagramsMessage
  return (unpackDatagrams(batch) ?? []).map((datagram) => ({
    kind: 'datagram', handleId: batch.handleId, data: datagram.data.slice(), address: datagram.address, port: datagram.port,
    family: datagram.address.includes(':') ? 'IPv6' : 'IPv4', dropped: batch.dropped
  }))
}
