// Reads the counts the built-in agent's session holds, without making the session when no host has: a persistent partition that was never made
// would be created on disk by asking for it. Tied to Electron.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { session as electronSession } from 'electron'
import { AGENT_DECLARATION_ID, AGENT_ORIGIN } from '../../builtin-agent/declaration.js'
import { hostPartition } from '../integration-host/host-partition.js'
import { USAGE_COOKIE } from '../../builtin-agent/usage-cookie.js'

export async function readUsageCookie (userData: string): Promise<string | undefined> {
  const partition = hostPartition(AGENT_ORIGIN, AGENT_DECLARATION_ID)
  if (partition === null || !existsSync(join(userData, 'Partitions', partition.slice('persist:'.length)))) return undefined
  const cookies = await electronSession.fromPartition(partition, { cache: false }).cookies.get({ name: USAGE_COOKIE })
  return cookies[0]?.value
}
