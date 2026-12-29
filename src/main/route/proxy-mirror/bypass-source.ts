// The part of a composed script that carries a manual proxy: the bypass rules `bypass-rules.ts` read as data, and the few functions that
// match a URL against them as Chromium does (a host pattern against the host in full, `<local>`, address blocks, the scheme, the
// effective port), and the answer each kind of URL gets. Text for Chromium's PAC context; it calls none of the helpers that look
// a host up (`dnsResolve`, `isInNet`, `myIpAddress`), and the script it ends up in holds no text of the computer's own, so nothing here
// is defended against a replaced built-in. Pure.

import type { BypassRule } from './bypass-rules.js'
import type { SchemeAnswers } from './proxy-rules.js'

/** A rule as the text holds it: `[0]` for `<local>`, `[1, scheme, pattern, port]` for a host pattern (`''` and `0` for none), `[2, bytes, prefix]` for a block. */
function encoded (rule: BypassRule): unknown[] {
  switch (rule.kind) {
    case 'local': return [0]
    case 'host': return [1, rule.scheme ?? '', rule.pattern, rule.port ?? 0]
    case 'block': return [2, rule.bytes, rule.prefix]
  }
}

/** Statements that define `bypassed(url, host)` and `answerFor(url)` in the scope they are put in. */
export function manualSource (answers: SchemeAnswers, rules: readonly BypassRule[]): string {
  return `var RULES = ${JSON.stringify(rules.map(encoded))};
var ANSWERS = ${JSON.stringify(answers)};
function globMatch (pattern, text) {
  var before = [];
  var j;
  for (j = 0; j <= text.length; j += 1) before.push(j === 0);
  for (var i = 0; i < pattern.length; i += 1) {
    var c = pattern[i];
    var now = [(c === '*' || c === '?') && before[0]];
    for (j = 1; j <= text.length; j += 1) {
      if (c === '*') now.push(before[j] || now[j - 1]);
      else if (c === '?') now.push(before[j] || before[j - 1]);
      else now.push(before[j - 1] && text[j - 1] === c);
    }
    before = now;
  }
  return before[text.length];
}
function ipv4 (host) {
  var parts = host.split('.');
  if (parts.length !== 4) return null;
  var bytes = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255];
  for (var i = 0; i < 4; i += 1) {
    var part = parts[i];
    if (part === '' || part.length > 3) return null;
    for (var j = 0; j < part.length; j += 1) if (part[j] < '0' || part[j] > '9') return null;
    var value = parseInt(part, 10);
    if (value > 255) return null;
    bytes.push(value);
  }
  return bytes;
}
function ipv6 (host) {
  var gap = host.indexOf('::');
  var first;
  var last = [];
  if (gap >= 0) {
    var head = host.substring(0, gap);
    var tail = host.substring(gap + 2);
    first = head === '' ? [] : head.split(':');
    last = tail === '' ? [] : tail.split(':');
  } else {
    first = host.split(':');
  }
  var missing = 8 - first.length - last.length;
  if (gap >= 0 ? missing < 0 : missing !== 0) return null;
  var groups = [];
  var i;
  for (i = 0; i < first.length; i += 1) groups.push(first[i]);
  for (i = 0; i < missing; i += 1) groups.push('0');
  for (i = 0; i < last.length; i += 1) groups.push(last[i]);
  var bytes = [];
  for (i = 0; i < groups.length; i += 1) {
    var group = groups[i];
    if (group === '' || group.length > 4) return null;
    for (var k = 0; k < group.length; k += 1) {
      var c = group[k];
      if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return null;
    }
    var value = parseInt(group, 16);
    bytes.push(value >> 8, value & 255);
  }
  return bytes;
}
function inBlock (bytes, block, prefix) {
  var whole = (prefix - (prefix % 8)) / 8;
  for (var i = 0; i < whole; i += 1) if (bytes[i] !== block[i]) return false;
  var rest = prefix % 8;
  if (rest === 0) return true;
  var mask = (255 << (8 - rest)) & 255;
  return (bytes[whole] & mask) === (block[whole] & mask);
}
function schemeOf (url) {
  var colon = url.indexOf(':');
  return colon < 0 ? '' : url.substring(0, colon).toLowerCase();
}
function portOf (url, scheme) {
  var start = url.indexOf('://');
  if (start >= 0) {
    start += 3;
    var end = start;
    while (end < url.length && url[end] !== '/' && url[end] !== '?' && url[end] !== '#') end += 1;
    var authority = url.substring(start, end);
    var at = authority.lastIndexOf('@');
    if (at >= 0) authority = authority.substring(at + 1);
    var colon = authority.lastIndexOf(':');
    if (colon > authority.lastIndexOf(']')) {
      var digits = authority.substring(colon + 1);
      var value = parseInt(digits, 10);
      if (digits !== '' && value === value) return value;
    }
  }
  return scheme === 'http' || scheme === 'ws' ? 80 : scheme === 'https' || scheme === 'wss' ? 443 : scheme === 'ftp' ? 21 : -1;
}
function bypassed (url, host) {
  var bare = host;
  if (bare[0] === '[') bare = bare.substring(1, bare.length - 1);
  var literal = bare.indexOf(':') >= 0;
  var bytes = literal ? ipv6(bare) : ipv4(bare);
  var shown = literal ? '[' + bare + ']' : bare;
  var scheme = schemeOf(url);
  var port = portOf(url, scheme);
  for (var i = 0; i < RULES.length; i += 1) {
    var rule = RULES[i];
    if (rule[0] === 0) {
      if (!literal && bytes === null && bare.indexOf('.') < 0) return true;
    } else if (rule[0] === 1) {
      if (rule[1] !== '' && rule[1] !== scheme) continue;
      if (rule[3] !== 0 && rule[3] !== port) continue;
      if (globMatch(rule[2], shown)) return true;
    } else if (bytes !== null && inBlock(bytes, rule[1], rule[2])) {
      return true;
    }
  }
  return false;
}
function answerFor (url) {
  var scheme = schemeOf(url);
  return scheme === 'http' ? ANSWERS.http : scheme === 'https' ? ANSWERS.https : scheme === 'ws' ? ANSWERS.ws : scheme === 'wss' ? ANSWERS.wss : scheme === 'ftp' ? ANSWERS.ftp : ANSWERS.other;
}
`
}
