// What the first line of a log file says about the run that wrote it, so a reader of a log with nothing else to go on
// can place it: the build, the system, the Electron it ran on, and which `ORIVON_*` switches were set. Names only: a
// switch's value can be a path or a key. Pure: the facts are read in diagnostics-runner.ts and passed in.

export interface RunFacts {
  readonly version: string
  readonly commit: string
  readonly channel: string
  readonly platform: string
  readonly arch: string
  readonly osRelease: string
  readonly electron: string
  readonly chromium: string
  readonly packaged: boolean
  readonly isPrivate: boolean
  /** Names of the `ORIVON_*` variables that were set, sorted. */
  readonly switches: readonly string[]
}

const SWITCH_NAME = /^ORIVON_[A-Z0-9_]{1,60}$/

/** The most switch names the header lists; a test harness can set dozens. */
export const MAX_SWITCHES = 30

/** The names of the `ORIVON_*` variables set in `env`, sorted; a variable named otherwise is not one of Orivon's. */
export function switchNames (env: Readonly<Record<string, string | undefined>>): string[] {
  return Object.keys(env).filter((name) => SWITCH_NAME.test(name) && env[name] !== undefined).sort()
}

/** The run as one line: what follows the run's id in the header. */
export function describeRun (facts: RunFacts): string {
  const listed = facts.switches.slice(0, MAX_SWITCHES)
  const more = facts.switches.length - listed.length
  const switches = listed.length === 0 ? 'no ORIVON_ switches' : `ORIVON_ switches ${listed.join(' ')}${more > 0 ? ` and ${String(more)} more` : ''}`
  return [
    `orivon ${facts.version} (build ${facts.commit})`,
    `channel ${facts.channel}`,
    `${facts.platform} ${facts.arch} ${facts.osRelease}`,
    `electron ${facts.electron}, chromium ${facts.chromium}`,
    facts.packaged ? 'packaged' : 'not packaged',
    facts.isPrivate ? 'private session' : 'regular session',
    switches
  ].join(' | ')
}
