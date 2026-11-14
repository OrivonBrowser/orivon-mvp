// The part of a composed script that decides, from a host alone, whether it goes to the name front, stays `DIRECT` for a developer
// run's resolver rules, or takes the computer's own answer. It is text for Chromium's PAC context, written as `pac-wrapper.ts`
// writes its check: characters compared by index against the domains' spellings, and nothing called on the host, on an
// array or on a prototype, so a script that replaces a built-in method changes nothing. It makes no lookup. The order of
// its rules is `NameRouter.pathOf`'s (`../../../protocols/name-router.ts`), which README.md's Design notes say is why.

import { OTHER_STOP_CHARACTERS } from '../../../protocols/name-router.js'
import type { NameLists } from './name-routing.js'

/** A domain as the table spells one: lower-case labels, no dot at either end. */
const NAME = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/

function checked (domains: readonly string[]): readonly string[] {
  for (const domain of domains) if (!NAME.test(domain)) throw new Error('a routed domain must be lower-case labels')
  return domains
}

/** Each character of `text` as its two spellings, so the check compares characters by index. */
function spelled (text: string): Array<[string, string]> {
  return [...text].map((character) => [character, character.toUpperCase()])
}

/** The domains as lists of spelled characters. */
function spellings (domains: readonly string[]): string {
  return JSON.stringify(checked(domains).map((domain) => spelled(domain)))
}

/** The statement that is true of a character the router reads as a dot: `.` and the full stops of other scripts, each as an escape, so the text stays ASCII. */
function stopTest (character: string): string {
  const escape = (stop: string): string => `\\u${(stop.codePointAt(0) as number).toString(16).padStart(4, '0')}`
  return [`${character} === '.'`, ...OTHER_STOP_CHARACTERS.map((stop) => `${character} === '${escape(stop)}'`)].join(' || ')
}

/** What the script answers for a host that goes to the name front on `port`: the front alone, never followed by `DIRECT`, so that a front that is down fails the request. */
export function frontAnswerOf (port: number): string {
  return `PROXY 127.0.0.1:${String(port)}`
}

/** The kinds `kindOf` answers with, as the text defines them. */
export const KIND_BASE = 0
export const KIND_FRONT = 1
export const KIND_DIRECT = 2

/**
 * Statements that define `kindOf(host)` in the scope they are put in: `KIND_FRONT` (answer `FRONT_ANSWER`), `KIND_DIRECT`
 * (answer `DIRECT`) or `KIND_BASE` (the computer's answer). With no `port` there is no front: a host the lists would send
 * there is the computer's own, and a host that is not a string is `DIRECT`.
 * A host that is exactly one of `lists.developer` (in either case, with no root dot) is `DIRECT` before any other test; the
 * statements for them are left out when there are none, so a script without any is the one it always was.
 */
export function nameTestSource (lists: NameLists, port: number | undefined): string {
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('the name front needs a port')
  const front = port === undefined ? [] : lists.front
  const developer = lists.developer.length === 0 ? '' : `var DEVELOPER = ${spellings(lists.developer)};\n`
  const developerKind = lists.developer.length === 0 ? '' : '  if (labelIn(host, 0, host.length, DEVELOPER)) return KIND_DIRECT;\n'
  return `var FRONT_ANSWER = ${port === undefined ? 'undefined' : JSON.stringify(frontAnswerOf(port))};
var KIND_BASE = ${String(KIND_BASE)};
var KIND_FRONT = ${String(KIND_FRONT)};
var KIND_DIRECT = ${String(KIND_DIRECT)};
var FRONT = ${spellings(front)};
var ENGINE = ${spellings(lists.engine)};
${developer}var OTHER_ON_FRONT = ${String(port !== undefined && lists.otherOnFront)};
function labelIn (host, from, to, set) {
  for (var s = 0; s < set.length; s += 1) {
    var label = set[s];
    if (label.length !== to - from) continue;
    var matches = true;
    for (var i = 0; i < label.length; i += 1) {
      var character = host[from + i];
      if (character !== label[i][0] && character !== label[i][1]) { matches = false; break; }
    }
    if (matches) return true;
  }
  return false;
}
function stop (character) {
  return ${stopTest('character')};
}
function numeric (host, from, to) {
  if (to - from >= 2 && host[from] === '0' && (host[from + 1] === 'x' || host[from + 1] === 'X')) {
    for (var i = from + 2; i < to; i += 1) {
      var c = host[i];
      if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) return false;
    }
    return true;
  }
  if (to === from) return false;
  for (var j = from; j < to; j += 1) if (host[j] < '0' || host[j] > '9') return false;
  return true;
}
function kindOf (host) {
  if (typeof host !== 'string') return FRONT_ANSWER === undefined ? KIND_DIRECT : KIND_FRONT;
${developerKind}  var end = host.length;
  while (end > 0 && stop(host[end - 1])) end -= 1;
  var start = 0;
  var last = 0;
  var dots = 0;
  var empty = false;
  var inFront = false;
  for (var i = 0; i <= end; i += 1) {
    if (i < end && host[i] === ':') return KIND_BASE;
    if (i < end && !stop(host[i])) continue;
    if (i === start) empty = true;
    else if (labelIn(host, start, i, FRONT)) inFront = true;
    if (i < end) dots += 1;
    last = start;
    start = i + 1;
  }
  if (host[0] === '[' || dots === 0 || numeric(host, last, end)) return KIND_BASE;
  if (FRONT_ANSWER !== undefined && ((empty && inFront) || labelIn(host, last, end, FRONT))) return KIND_FRONT;
  if (labelIn(host, last, end, ENGINE)) return KIND_BASE;
  return OTHER_ON_FRONT ? KIND_FRONT : KIND_BASE;
}
`
}
