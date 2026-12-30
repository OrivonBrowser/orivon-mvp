// What the parity server received, made comparable: one set of facts per browser, the reference file's text, and the
// comparison of the two against the differences that are written down (./differences.json).

/** Request headers that say nothing of the browser: the server's address, a body's size. */
const UNCOMPARED_HEADERS = new Set(['host', 'connection', 'content-length', 'origin'])
/** The paths whose request headers are compared. The favicon is left out: Orivon asks for it itself, at its own time. */
const COMPARED_PATHS = ['/', '/frame', '/collect.js', '/part', '/worker.js', '/from-worker']

/** The build number after the major differs between two builds of one Chromium. */
const majorOnly = (value) => value.replace(/\b(\d+)\.\d+\.\d+\.\d+\b/g, '$1.x')

/** `raw` is what `startParityServer` resolved with. */
export function factsOf (raw) {
  if (raw.failed !== undefined) throw new Error(`the collecting page failed: ${raw.failed}`)
  const groups = { ...raw.groups }
  for (const path of COMPARED_PATHS) {
    const sent = raw.headers[path]
    if (sent === undefined) throw new Error(`the server received no request for ${path}`)
    groups[`request ${path}`] = Object.fromEntries(Object.entries(sent).filter(([name]) => !UNCOMPARED_HEADERS.has(name)))
  }
  return Object.fromEntries(Object.entries(groups).map(([group, entries]) =>
    [group, Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, majorOnly(String(value))]))]))
}

const sorted = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))

/** The reference file: one line per group, everything sorted, so that a new recording reads as a diff. */
export function referenceText (chromium, groups) {
  const lines = Object.entries(sorted(groups)).map(([group, entries]) => `  ${JSON.stringify(group)}: ${JSON.stringify(sorted(entries))}`)
  return `{\n "chromium": ${JSON.stringify(chromium)},\n "groups": {\n${lines.join(',\n')}\n }\n}\n`
}

/**
 * Every difference between two sets of facts, keyed `group/name`, with Orivon's value (null where it has none). A group
 * only one side has is the single key `group/*`.
 */
export function differencesOf (chromium, orivon) {
  const found = new Map()
  for (const group of new Set([...Object.keys(chromium), ...Object.keys(orivon)])) {
    const [theirs, ours] = [chromium[group], orivon[group]]
    if (theirs === undefined || ours === undefined) {
      found.set(`${group}/*`, { chromium: theirs === undefined ? null : 'present', orivon: ours === undefined ? null : 'present' })
      continue
    }
    for (const name of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
      if (theirs[name] !== ours[name]) found.set(`${group}/${name}`, { chromium: theirs[name] ?? null, orivon: ours[name] ?? null })
    }
  }
  return found
}

/** What Chromium keeps the same on every system, and so is compared off Linux, where the reference is not recorded. */
function comparedEverywhere (key) {
  if (/^request .*\/(accept-language|sec-ch-ua-platform|user-agent)$/.test(key)) return false
  return key.startsWith('request ') || key.startsWith('chrome/')
}

/**
 * What is wrong, as lines to print: a difference nobody wrote down, one written down that is gone, or one whose value
 * in Orivon changed. `written` is ./differences.json.
 */
export function problemsOf (chromium, orivon, written, platform) {
  const compared = (key) => platform === 'linux' || comparedEverywhere(key)
  const found = differencesOf(chromium, orivon)
  const listed = new Map(written.flatMap((entry) => Object.entries(entry.differs)))
  const problems = []
  for (const [key, { chromium: theirs, orivon: ours }] of found) {
    if (!compared(key)) continue
    if (!listed.has(key)) problems.push(`not written down  ${JSON.stringify(key)}: ${JSON.stringify(ours)}  (Chromium: ${JSON.stringify(theirs)})`)
    else if (listed.get(key) !== ours) problems.push(`changed           ${JSON.stringify(key)}: ${JSON.stringify(ours)}  (written down: ${JSON.stringify(listed.get(key))})`)
  }
  for (const key of listed.keys()) {
    if (compared(key) && !found.has(key)) problems.push(`no longer differs ${JSON.stringify(key)}`)
  }
  return problems
}
