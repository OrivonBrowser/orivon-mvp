/**
 * The computer asleep, for the bad-network rows (./eth-canary-network.mjs): every process of the browser is stopped,
 * the namespace's link goes down, and on waking every connection from before is dead: its packets are dropped for good,
 * as a router that forgot it drops them. The wall clock and the monotonic clock both move during the sleep, as on
 * Windows. The monotonic clock of a suspended Linux or macOS machine stands still, which no runner can be made to do.
 */
import { readFileSync, writeFileSync } from 'node:fs'

/** How long past the time the first page took to be readable a page may take to be readable after waking. */
export const MARGIN_MS = 20_000
/** The limit for a load the sleep interrupted, which has no first load of its own to be measured against. */
export const INTERRUPTED_LIMIT_MS = 40_000

/**
 * `forS` asleep; `duringLoad` falls asleep as the first page asks for its files; `lateS` has the network back that long
 * after waking. `awake` never sleeps and keeps its network: what
 * the same pages take in a browser that was only left alone that long. A row that is
 * `onDemand` is run only when named.
 */
export const SLEEP_ROWS = [
  { id: 'idle-second', sleep: { forS: 180, awake: true }, onDemand: true },
  { id: 'sleep-3m', sleep: { forS: 180 } },
  { id: 'sleep-3m-loading', sleep: { forS: 180, duringLoad: true } },
  { id: 'sleep-40m', sleep: { forS: 2400 }, onDemand: true },
  { id: 'sleep-40m-late', sleep: { forS: 2400, lateS: 60 }, onDemand: true },
  { id: 'sleep-5h', sleep: { forS: 18_000 }, onDemand: true }
]

/** The line the live spec writes when the first page is open and the computer may sleep, or when it asks for its files. */
export const fallsAsleep = (sleep, line) => line.includes(sleep.duringLoad === true ? 'the page\'s files are being asked for' : 'ready to sleep')

const BROWSER = /\/electron\/dist\/electron(?=\s|$)/

/**
 * The browser's processes among `processes`: Electron and everything it started, the local nodes among them.
 * @param {Array<{ pid: number, ppid: number, command: string }>} processes
 */
export function browserPids (processes) {
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]))
  const ofBrowser = (pid, seen = new Set()) => {
    const entry = byPid.get(pid)
    if (entry === undefined || seen.has(pid)) return false
    seen.add(pid)
    if (BROWSER.test(entry.command)) return true
    return ofBrowser(entry.ppid, seen)
  }
  return processes.filter((entry) => ofBrowser(entry.pid)).map((entry) => entry.pid)
}

/** The connections `conntrack -L` lists, each in the direction it was opened. */
export function flowsOf (listing) {
  return listing.split('\n').flatMap((line) => {
    const found = /^(tcp|udp)\s.*?src=(\S+) dst=(\S+) sport=(\d+) dport=(\d+)/.exec(line)
    return found === null ? [] : [{ proto: found[1], source: found[2], address: found[3], sport: Number(found[4]), dport: Number(found[5]) }]
  })
}

/** The nft commands that drop every packet of those connections, either way, on the namespace's forwarding chain. */
export function deadRules (flows, link) {
  return ['tcp', 'udp'].flatMap((proto) => {
    const of = flows.filter((flow) => flow.proto === proto)
    if (of.length === 0) return []
    const set = `{ ${of.map((flow) => `${flow.address} . ${flow.sport} . ${flow.dport}`).join(', ')} }`
    return [
      `add rule inet ethnet forward iifname "${link}" ip daddr . ${proto} sport . ${proto} dport ${set} counter drop`,
      `add rule inet ethnet forward oifname "${link}" ip saddr . ${proto} dport . ${proto} sport ${set} counter drop`
    ]
  }).join('\n') + '\n'
}

function processesOf (pids) {
  return pids.flatMap((pid) => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      return [{ pid, ppid: Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]), command: readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ') }]
    } catch { return [] }
  })
}

/**
 * Puts one row to sleep and wakes it. `net` is how the row's namespace is reached; `wakeFile` is where the spec reads
 * the times, and `said` what happened, for the table.
 */
export function sleeper ({ sleep, wakeFile, net }) {
  const said = {}
  const timers = []
  let stopped = []
  const later = (ms, work) => timers.push(setTimeout(() => { try { work() } catch (error) { said.error = error.message } }, ms))
  const pause = () => {
    const running = browserPids(processesOf(net.pids()))
    stopped = [...new Set([...stopped, ...running])]
    net.signal('STOP', running)
  }
  let flows = []
  const wake = () => {
    said.connections = flows.length
    if (flows.length > 0) net.rules(deadRules(flows, net.link))
    const awake = Date.now()
    const lateMs = (sleep.lateS ?? 0) * 1000
    if (lateMs === 0) net.up()
    else later(lateMs, net.up)
    net.signal('CONT', stopped)
    writeFileSync(wakeFile, JSON.stringify({ awake, networkBack: awake + lateMs }))
  }
  return {
    onLine (line) {
      if (said.asleep !== undefined || !fallsAsleep(sleep, line)) return
      if (sleep.awake === true) {
        said.asleep = 0
        later(sleep.forS * 1000, () => writeFileSync(wakeFile, JSON.stringify({ networkBack: Date.now() })))
        return
      }
      try {
        pause()
        // A process started while the first ones were being stopped.
        pause()
        said.asleep = stopped.length
        // Listed as they were when the computer fell asleep: a UDP entry is forgotten within minutes.
        flows = flowsOf(net.connections())
        net.down()
        later(sleep.forS * 1000, wake)
      } catch (error) { said.error = error.message }
    },
    /** A reason the row's sleep did not happen as asked, or nothing. */
    end () {
      for (const timer of timers) clearTimeout(timer)
      if (said.error !== undefined) return `the sleep failed: ${said.error}`
      if (said.asleep === undefined) return 'the browser was never put to sleep'
      if (sleep.awake === true) return undefined
      if (said.asleep === 0) return 'no process of the browser was stopped'
      if (said.connections === undefined) return 'the row ended before the browser woke'
      return said.connections === 0 ? 'no connection was open to die' : undefined
    },
    said
  }
}

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`
/** A reload is a title and a finished load; a first visit is readable before its last file is in. */
const readableMs = (page) => page.steps?.readableMs ?? page.ms
const took = (name, page) => page.ok
  ? `${name} readable ${seconds(readableMs(page))}${page.steps === undefined ? '' : `, whole ${seconds(page.ms)}`}`
  : `${name} not in ${seconds(page.ms)} (${page.title})`

/**
 * A sleep row's one attempt for the table, from the spec's result: opened only when every page asked for after waking
 * showed, and was readable in time. The whole page is not held to the limit: its files come from peers, and take from
 * 13 to 57 s with or without a sleep.
 * @param {{ sites: Array<{ attempts: any[] }>, sleep?: { first: any, second: any, reload?: any } }} result
 */
export function sleptAttempt (result, sleep, said) {
  const woke = result.sleep
  if (woke === undefined) return { attempt: result.sites[0]?.attempts[0], note: 'the first page did not open, so nothing was asked after waking' }
  const interrupted = sleep.duringLoad === true
  const limit = interrupted ? INTERRUPTED_LIMIT_MS : readableMs(woke.first) + MARGIN_MS
  const after = [interrupted ? woke.first : woke.reload, woke.second]
  const late = after.some((one) => one.ok && readableMs(one) > limit)
  const failed = after.find((one) => !one.ok)
  const reloaded = woke.reload === undefined ? '' : `, ${took('vitalik.eth reloaded', woke.reload)}`
  const note = [
    `first load ${seconds(readableMs(woke.first))}${interrupted ? ' from waking' : ''}; after waking: ${took('walletbeat.eth', woke.second)}${reloaded}`,
    late ? `over the ${seconds(limit)} allowed` : undefined,
    said.connections === undefined ? undefined : `${said.connections} connections died, ${said.dropped ?? 0} packets sent on them`
  ].filter((part) => part !== undefined).join('; ')
  return { attempt: { ...woke.second, ok: failed === undefined && !late, title: (failed ?? woke.second).title, words: (failed ?? woke.second).words }, note }
}
