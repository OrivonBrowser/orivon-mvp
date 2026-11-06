// The sheet the person is shown when a scan found something that blocks: each finding named, and three answers. It says what the files
// are (the ones that would be published, not a copy), what was found and where, and what each answer does. Pure over the findings, so it is
// unit tested with no window; the words of a finding are fixed sentences and a path, never a matched secret.

import type { QuestionSpec } from '../shell/question/question-spec.js'
import type { Finding, FindingKind } from './types.js'

/** The button numbers, in the order the buttons are given: the first is the one the panel draws as the main answer, which is the safe one. */
export const EXCLUDE_FILES = 0
export const ASK_THE_AGENT = 1
export const PUBLISH_ANYWAY = 2

/** Findings listed before the sheet says how many more there are: the panel is a small place. */
export const SHEET_LINES = 14
const TITLE = 'Check before publishing'
/** The longest line of a finding on the sheet: the panel holds 4000 characters of detail, and the closing paragraph that says what the answers do must always fit. */
const LINE_MAX = 170

const HEADINGS: Readonly<Record<FindingKind, string>> = {
  secret: 'Secrets',
  location: 'Where a photo was taken',
  'image-metadata': 'Details inside photos',
  'source-map': 'Source maps',
  limit: 'Not checked (limits)',
  unreadable: 'Not checked (could not be read)',
  'other-server': 'Other servers a visitor would reach'
}

/** Where a scan stopped short comes before the details of photos and source maps: it must not be the line a long list cuts off. */
const ORDER: readonly FindingKind[] = ['secret', 'location', 'limit', 'unreadable', 'image-metadata', 'source-map']

/** A name from the site on one line of the sheet: a line break or any other control character in it would draw lines the sheet did not write. */
const plain = (name: string): string => name.replace(/[\u0000-\u001f\u007f]/gu, '?')

const clipped = (line: string): string => line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line

const where = (finding: Finding): string => `${finding.path === '' ? 'The site' : plain(finding.path)}${finding.line === undefined ? '' : ` (line ${String(finding.line)})`}`

/** The origins the files would load, each with the files that name it. Not a block, listed so the person knows. */
function serversLine (warnings: readonly Finding[]): string[] {
  const files = new Map<string, Set<string>>()
  for (const warning of warnings) {
    const origin = warning.reason.slice(warning.reason.lastIndexOf(' ') + 1)
    files.set(origin, (files.get(origin) ?? new Set()).add(warning.path))
  }
  const lines = [...files.entries()].slice(0, 4).map(([origin, paths]) => clipped(`  ${origin} (in ${[...paths].slice(0, 2).map(plain).join(', ')}${paths.size > 2 ? `, and ${String(paths.size - 2)} more` : ''})`))
  return lines.length === 0 ? [] : ['', 'Not blocking: other servers a visitor would reach', ...lines, ...(files.size > 4 ? [`  and ${String(files.size - 4)} more`] : [])]
}

/** The sheet for `findings` (the blocking ones decide that a sheet opens; the warnings ride along). */
export function sheetOf (findings: readonly Finding[], origin?: string): QuestionSpec {
  const blocking = findings.filter((finding) => finding.severity === 'block')
  const warnings = findings.filter((finding) => finding.severity === 'warn')
  const lines: string[] = []
  let listed = 0
  for (const kind of ORDER) {
    const group = blocking.filter((finding) => finding.kind === kind)
    if (group.length === 0 || listed >= SHEET_LINES) continue
    if (lines.length > 0) lines.push('')
    lines.push(`${HEADINGS[kind]} (${String(group.length)})`)
    for (const finding of group) {
      if (listed >= SHEET_LINES) break
      lines.push(clipped(`  ${where(finding)}: ${finding.reason}`))
      listed += 1
    }
  }
  if (blocking.length > listed) lines.push('', `and ${String(blocking.length - listed)} more`)
  const count = blocking.length
  return {
    kind: 'consent',
    warning: true,
    title: TITLE,
    ...(origin === undefined ? {} : { origin }),
    message: `Nothing is published yet. In the files that would be, Orivon found ${String(count)} thing${count === 1 ? '' : 's'} you may not want to publish.`,
    detail: [...lines, ...serversLine(warnings), '', 'Exclude removes the files from the publish: the site is imported again without them, and that is a new copy to preview. Publish anyway announces these exact files. Ask the agent publishes nothing and tells it what was found.'].join('\n'),
    buttons: ['Exclude these files', 'Ask the agent', 'Publish anyway'],
    cancelId: ASK_THE_AGENT,
    guarded: [PUBLISH_ANYWAY],
    focus: EXCLUDE_FILES
  }
}
