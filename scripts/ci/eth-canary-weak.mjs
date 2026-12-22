/**
 * A weak computer for the eth canary (eth-canary-network.mjs): a cgroup that holds Orivon's processes, and only
 * them, to a slower processor, less memory or a slower disk, and counts what each process used. Orivon enters it
 * through a stand-in for Electron's executable (ELECTRON_OVERRIDE_DIST_PATH), so the test runner and the virtual
 * display run unlimited. Linux with cgroup v2 and passwordless sudo, as a GitHub runner is.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { basename, join, resolve } from 'node:path'

// A second mount of the cgroup tree: `ip netns exec` mounts a fresh /sys, which hides the usual one from inside.
const TREE = '/mnt/ethcg'
const CGROUP = `${TREE}/ethlimit`
const PERIOD_US = 100_000
const SAMPLE_MS = 1_000
const TICKS_PER_SECOND = 100

/**
 * What to write into the cgroup for a limit. `cpu` is in cores' worth of time, `diskMBs` bounds reads and writes of
 * `disk` (a `major:minor`), with the 120 operations a second a hard disk manages.
 * @param {{ cpu?: number, memoryMb?: number, swapMb?: number, diskMBs?: number }} limit
 * @param {string} [disk]
 */
export function cgroupWrites ({ cpu, memoryMb, swapMb, diskMBs }, disk) {
  const writes = {}
  if (cpu !== undefined) writes['cpu.max'] = `${Math.round(cpu * PERIOD_US)} ${PERIOD_US}`
  if (memoryMb !== undefined) writes['memory.max'] = String(memoryMb * 1024 * 1024)
  if (swapMb !== undefined) writes['memory.swap.max'] = String(swapMb * 1024 * 1024)
  if (diskMBs !== undefined) writes['io.max'] = `${disk} rbps=${diskMBs * 1024 * 1024} wbps=${diskMBs * 1024 * 1024} riops=120 wiops=120`
  return writes
}

/** The stand-in for Electron: it joins the cgroup, and with `trace` records every connect() of the tree. */
export function wrapperScript ({ binary, cgroup, trace }) {
  const entered = cgroup === undefined ? '' : `echo $$ | sudo -n tee ${cgroup}/cgroup.procs >/dev/null || exit 97\n`
  const traced = trace === undefined ? '' : `strace -f --seccomp-bpf -qq -tt -yy -e trace=connect -o '${trace}' `
  return `#!/bin/sh\n${entered}exec ${traced}'${binary}' "$@"\n`
}

/** Makes the stand-in in `folder` and says which environment makes Playwright start it. */
export function standIn (folder, { cgroup, trace }) {
  mkdirSync(folder, { recursive: true })
  const file = join(folder, 'electron')
  writeFileSync(file, wrapperScript({ binary: resolve('node_modules', 'electron', 'dist', 'electron'), cgroup: cgroup ? CGROUP : undefined, trace }))
  chmodSync(file, 0o755)
  return `ELECTRON_OVERRIDE_DIST_PATH=${folder}`
}

export function setUpCgroup (limit, { sudo, sh }) {
  removeCgroup({ sudo })
  sudo(['sh', '-c', `mkdir -p ${TREE}; mountpoint -q ${TREE} || mount -t cgroup2 none ${TREE}; for c in cpu memory io; do echo +$c > ${TREE}/cgroup.subtree_control || true; done`])
  sudo(['mkdir', CGROUP])
  let disk
  if (limit.diskMBs !== undefined) {
    // io.max takes the whole disk, not the partition the files are on.
    const part = sh(['findmnt', '-no', 'SOURCE', '/']).trim()
    const whole = sh(['lsblk', '-no', 'PKNAME', part]).trim().split('\n')[0] || basename(part)
    disk = readFileSync(`/sys/block/${whole}/dev`, 'utf8').trim()
  }
  for (const [file, value] of Object.entries(cgroupWrites(limit, disk))) sudo(['tee', `${CGROUP}/${file}`], { input: value })
  // Or the slow disk is never read: everything the run needs is already in memory.
  if (limit.diskMBs !== undefined) sudo(['sh', '-c', 'sync; echo 3 > /proc/sys/vm/drop_caches'])
}

export function removeCgroup ({ sudo }) {
  if (!existsSync(CGROUP)) return
  sudo(['sh', '-c', `echo 1 > ${CGROUP}/cgroup.kill; for i in 1 2 3 4 5 6 7 8 9 10; do rmdir ${CGROUP} && break; sleep 0.5; done`], { optional: true })
}

const read = (file) => { try { return readFileSync(file, 'utf8') } catch { return '' } }
const field = (text, name) => Number(new RegExp(`^${name} (\\d+)`, 'm').exec(text)?.[1] ?? 0)

/** What a process is, from its command line: Chromium's kind, or the program's own name. */
export function labelOf (argv) {
  const words = argv.flatMap((word) => word.split(' ')).filter((word) => word !== '')
  const type = words.find((word) => word.startsWith('--type='))?.slice('--type='.length)
  if (type === 'utility') return `utility ${words.find((word) => word.startsWith('--utility-sub-type='))?.split('=')[1]?.split('.').at(-1) ?? ''}`.trim()
  if (type !== undefined) return type
  const program = basename(words[0] ?? '?')
  return program === 'electron' ? 'main' : program
}

/**
 * Samples the cgroup's processes until `stop`, which gives the seconds of processor each one used and the cgroup's
 * own totals. A process's name from Orivon itself (`names`, pid to name) is used where there is one.
 */
export function sampleCgroup () {
  const seen = new Map()
  const timeline = []
  const started = performance.now()
  const take = () => {
    for (const pid of read(`${CGROUP}/cgroup.procs`).split('\n').filter((line) => line !== '')) {
      const stat = read(`/proc/${pid}/stat`)
      if (stat === '') continue
      // The fields after the program's name, which may hold spaces: utime and stime are the 12th and 13th.
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      const argv = read(`/proc/${pid}/cmdline`).split('\0')
      seen.set(Number(pid), { label: labelOf(argv), seconds: (Number(fields[11]) + Number(fields[12])) / TICKS_PER_SECOND })
    }
    timeline.push({ atS: Math.round((performance.now() - started) / 100) / 10, seconds: Object.fromEntries([...seen].map(([pid, at]) => [pid, at.seconds])) })
  }
  const timer = setInterval(take, SAMPLE_MS)
  return {
    stop: (names = new Map()) => {
      clearInterval(timer)
      const stat = read(`${CGROUP}/cpu.stat`)
      return {
        processor: `${cpus()[0]?.model.trim()} x${cpus().length}`,
        cpuSeconds: field(stat, 'usage_usec') / 1e6,
        throttledSeconds: field(stat, 'throttled_usec') / 1e6,
        peakBytes: Number(read(`${CGROUP}/memory.peak`)),
        oomKills: field(read(`${CGROUP}/memory.events`), 'oom_kill'),
        processes: [...seen].map(([pid, at]) => ({ pid, label: names.get(pid) ?? at.label, seconds: at.seconds })),
        timeline
      }
    }
  }
}

/** One line for the table: the totals, and the processes that used the most. */
export function usageNote (usage) {
  const byLabel = Map.groupBy(usage.processes, (entry) => entry.label)
  const top = [...byLabel].map(([label, entries]) => [label, entries.reduce((sum, entry) => sum + entry.seconds, 0)])
    .sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, seconds]) => `${label} ${seconds.toFixed(1)}`)
  return `cpu ${usage.cpuSeconds.toFixed(0)} s (${top.join(', ')}), held back ${usage.throttledSeconds.toFixed(0)} s, peak ${(usage.peakBytes / 1024 ** 3).toFixed(2)} GiB${usage.oomKills > 0 ? `, ${usage.oomKills} killed for memory` : ''}`
}
