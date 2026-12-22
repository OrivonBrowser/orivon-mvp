// Reads the counts the built-in agent's session holds, without making the session when no host has: a persistent partition that was never made
// would be created on disk by asking for it. Tied to Electron.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { session as electronSession } from 'electron'
import { AGENT_DECLARATION_ID, AGENT_ORIGIN } from '../../packages/agent/integration/declaration.js'
import { hostPartition } from '../integration-host/host-partition.js'
import { LAST_TASK_PARTS, lastTaskCookie, parseLastTask } from '../../packages/agent/integration/last-task.js'
import type { LastTask } from '../../packages/agent/integration/last-task.js'
import { USAGE_COOKIE } from '../../packages/agent/integration/usage-cookie.js'

export async function readUsageCookie (userData: string): Promise<string | undefined> {
  const partition = hostPartition(AGENT_ORIGIN, AGENT_DECLARATION_ID)
  if (partition === null || !existsSync(join(userData, 'Partitions', partition.slice('persist:'.length)))) return undefined
  const cookies = await electronSession.fromPartition(partition, { cache: false }).cookies.get({ name: USAGE_COOKIE })
  return cookies[0]?.value
}

/** The task the agent's hidden page last left in its session's cookies, or null; read only when the person includes it in a report, and never creating the session. */
export async function readLastTask (userData: string): Promise<LastTask | null> {
  const partition = hostPartition(AGENT_ORIGIN, AGENT_DECLARATION_ID)
  if (partition === null || !existsSync(join(userData, 'Partitions', partition.slice('persist:'.length)))) return null
  const jar = electronSession.fromPartition(partition, { cache: false }).cookies
  const values: string[] = []
  for (let part = 0; part < LAST_TASK_PARTS; part++) {
    const found = await jar.get({ name: lastTaskCookie(part) })
    if (found[0] === undefined) break
    values.push(found[0].value)
  }
  return parseLastTask(values)
}
