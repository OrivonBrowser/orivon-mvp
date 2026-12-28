// The hidden page of the tunnel reads: it answers the read group of `IPFS_0_1` (`get`, `stat`) from the public gateways, as an instance on the tunnel a site's call serves. It keeps nothing per site but the blocks
// of its run, which it drops when the browser retires a site's space.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { createReadFunctions } from '../node/provided.js'
import { createReads } from '../node/read.js'
import { TUNNEL_CODE } from './declaration.js'
import { createGatewayReader } from './gateway-reader.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const reader = createGatewayReader(async (url, init) => await fetch(url, init))
surface.provide(TUNNEL_CODE, createReadFunctions({ reads: createReads({ reader }), refusal: surface.refusal, limit: surface.limit, unavailable: surface.unavailable }))
surface.onForget(async (partitions, cleared) => {
  if (cleared === true) reader.forgetAll()
  else for (const partition of partitions) reader.forget(partition)
})
