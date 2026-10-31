// What kind of socket each descriptor of a process is, read from the process's own network tables, so a process in a
// network namespace of its own is classified by the tables it can see and not by the reader's. A netlink socket is not
// among the network kinds: it talks to the kernel only. Linux only.
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'

const TABLES = ['unix', 'tcp', 'tcp6', 'udp', 'udp6', 'udplite', 'udplite6', 'raw', 'raw6', 'netlink', 'packet'] as const

/** The tables a socket of the kinds that reach another computer lives in. */
export const NETWORK_TABLES: readonly string[] = ['tcp', 'tcp6', 'udp', 'udp6', 'udplite', 'udplite6', 'raw', 'raw6', 'packet']

function readTable (pid: number, name: string): string {
  try { return readFileSync(`/proc/${String(pid)}/net/${name}`, 'utf8') } catch { return '' }
}

/** One word for each socket the process holds: the table it is listed in (`unix`, `tcp`, `netlink`), or `unlisted`. */
export function socketKindsOf (pid: number): string[] {
  const tables = TABLES.map((name) => [name, readTable(pid, name)] as const)
  return readdirSync(`/proc/${String(pid)}/fd`).flatMap((fd) => {
    let link: string
    try { link = readlinkSync(`/proc/${String(pid)}/fd/${fd}`) } catch { return [] }
    const socket = /^socket:\[(\d+)\]$/.exec(link)
    if (socket === null) return []
    const inode = new RegExp(`\\s${socket[1] ?? ''}(?:\\s|$)`, 'm')
    return [tables.find(([, text]) => inode.test(text))?.[0] ?? 'unlisted']
  })
}
