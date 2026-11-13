// The system's proxy script made safe to hand to Chromium: a script of our own that decides every name Orivon carries (to the name
// front, or `DIRECT` for the launch rules) before the system's text runs, and runs that text where it cannot reach what decides it.
// Pure: it only builds text, which Chromium's PAC context runs. README.md's Design notes say why each piece of it is as it is.

import { nameTestSource } from './name-test.js'
import type { NameLists } from './name-routing.js'

/** `text` as a string literal of plain ASCII, one escape per UTF-16 unit outside the printable range, so no charset or line terminator changes what it says. */
function literal (text: string): string {
  let out = '"'
  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at)
    if (unit === 0x22) out += '\\"'
    else if (unit === 0x5c) out += '\\\\'
    else if (unit >= 0x20 && unit <= 0x7e) out += text[at]
    else out += `\\u${unit.toString(16).padStart(4, '0')}`
  }
  return `${out}"`
}

/**
 * The text of a proxy script that answers a host `nameTestSource` sends to the front with the front (`port`), a host under a suffix of
 * `lists.direct` (with any number of root dots, an empty label after the suffix, in any case) with `DIRECT`, and every other host with the
 * answer of `script`. `script` runs once, as the body of a function made inside the closure, so it cannot reach the closure's names; the
 * global `FindProxyForURL` Chromium reads is an accessor that cannot be redefined or deleted, and a script that assigns the name has what it
 * assigned taken as its own function. A script that throws, does not compile or defines no function answers `DIRECT` for every host
 * the lists leave to it, as Chromium does for a script that fails, and an assignment made after it failed is ignored; an answer that is
 * not a string of ASCII is a failure of the call and so is `DIRECT` too. The front's answer has no fallback after it.
 */
export function wrapPacScript (script: string, lists: NameLists, port?: number): string {
  return `(function (g) {
'use strict';
var TEXT = ${literal(script)};
${nameTestSource(lists, port)}var system;
var assigned = false;
var loading = true;
var failed = false;
function plain (answer) {
  if (typeof answer !== 'string') return 'DIRECT';
  for (var i = 0; i < answer.length; i += 1) if (answer[i] > '\\x7f') return 'DIRECT';
  return answer;
}
function wrapped (url, host) {
  var kind = kindOf(host);
  if (kind === KIND_FRONT) return FRONT_ANSWER;
  if (kind === KIND_DIRECT) return 'DIRECT';
  try { return plain(system(url, host)); } catch (error) { return 'DIRECT'; }
}
Object.defineProperty(g, 'FindProxyForURL', {
  configurable: false,
  enumerable: true,
  get: function () { return loading ? system : wrapped; },
  set: function (value) { if (failed) return; system = value; assigned = true; }
});
try {
  var found = Function(TEXT + '\\n;return FindProxyForURL').call(g);
  if (!assigned) system = found;
} catch (error) { system = undefined; failed = true; }
loading = false;
})(this);
`
}

/** What every address of a script of Orivon's own starts with: `pacDataUrl` makes it, and a script at any other address is someone else's code. */
export const PAC_DATA_PREFIX = 'data:application/x-ns-proxy-autoconfig;base64,'

/** `source` as the `data:` address `setProxy` takes for `pacScript`; the source is the ASCII `wrapPacScript` makes, and anything else is refused, because base64 of Latin-1 would change what a character says. */
export function pacDataUrl (source: string): string {
  if (!/^[\n\x20-\x7e]*$/.test(source)) throw new Error('a proxy script must be ASCII')
  return `${PAC_DATA_PREFIX}${Buffer.from(source, 'latin1').toString('base64')}`
}
