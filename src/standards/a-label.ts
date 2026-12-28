// Whether an `xn--` label is a real one. URL parsers disagree on this from version to version (some read any `xn--` label as it stands),
// and a name is written once and read by all of them, so the rule is held here: RFC 3492's decoding, strict, with nothing left to repair.

const BASE = 36
const T_MIN = 1
const T_MAX = 26
const SKEW = 38
const DAMP = 700
const FIRST = 0x80

function adapted (delta: number, points: number, first: boolean): number {
  let left = first ? Math.floor(delta / DAMP) : delta >> 1
  left += Math.floor(left / points)
  let k = 0
  for (; left > ((BASE - T_MIN) * T_MAX) >> 1; k += BASE) left = Math.floor(left / (BASE - T_MIN))
  return k + Math.floor(((BASE - T_MIN + 1) * left) / (left + SKEW))
}

const threshold = (k: number, bias: number): number => k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias

/** The value of a digit of lowercase Punycode: `a` to `z`, then `0` to `9`. */
function digitOf (code: number): number {
  if (code >= 0x61 && code <= 0x7a) return code - 0x61
  return code >= 0x30 && code <= 0x39 ? code - 0x30 + 26 : BASE
}

/** What lowercase Punycode stands for, or undefined where it stands for nothing. */
function decoded (text: string): string | undefined {
  const mark = text.lastIndexOf('-')
  const points = Array.from(mark > 0 ? text.slice(0, mark) : '', (letter) => letter.charCodeAt(0))
  let at = mark > 0 ? mark + 1 : 0
  let code = FIRST
  let bias = 72
  for (let index = 0; at < text.length; index += 1) {
    const before = index
    for (let weight = 1, k = BASE; ; k += BASE) {
      if (at >= text.length) return undefined
      const digit = digitOf(text.charCodeAt(at++))
      if (digit >= BASE) return undefined
      index += digit * weight
      if (index > 0x7fffffff) return undefined
      const t = threshold(k, bias)
      if (digit < t) break
      weight *= BASE - t
    }
    const count = points.length + 1
    bias = adapted(index - before, count, before === 0)
    code += Math.floor(index / count)
    index %= count
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return undefined
    points.splice(index, 0, code)
  }
  return String.fromCodePoint(...points)
}

/** The Punycode of `points`, which RFC 3492 makes one text of: an `xn--` label written any other way is none. */
function encoded (points: readonly number[]): string {
  let text = points.filter((point) => point < FIRST).map((point) => String.fromCharCode(point)).join('')
  const plain = text.length
  if (plain > 0) text += '-'
  let code = FIRST
  let delta = 0
  let bias = 72
  for (let done = plain; done < points.length; delta += 1, code += 1) {
    const next = Math.min(...points.filter((point) => point >= code))
    delta += (next - code) * (done + 1)
    code = next
    for (const point of points) {
      if (point < code) delta += 1
      if (point !== code) continue
      let left = delta
      for (let k = BASE; ; k += BASE) {
        const t = threshold(k, bias)
        const digit = left < t ? left : t + (left - t) % (BASE - t)
        text += String.fromCharCode(digit < 26 ? digit + 0x61 : digit - 26 + 0x30)
        if (left < t) break
        left = Math.floor((left - t) / (BASE - t))
      }
      bias = adapted(delta, done + 1, done === plain)
      delta = 0
      done += 1
    }
  }
  return text
}

/** Letters outside ASCII, none of them a control, a space, private or unassigned: what is left once the two joiners, which some scripts spell with, are out. */
const UNUSABLE = /[\p{Cc}\p{Cf}\p{Cn}\p{Co}\p{Cs}\p{Z}]/u
const JOINERS = /[\u200c\u200d]/g
/** IDNA writes a name in small letters, and Cherokee in the capitals it was first encoded with. */
const CAPITALS = /[\p{Lu}\p{Lt}]/u
const CHEROKEE = /[\u13a0-\u13f5]/g

/** Whether `text` is written as IDNA leaves a label: composed, in one form of each character, and with nothing in it a name cannot hold. */
function isIdnaText (text: string): boolean {
  return /[^\0-\x7f]/.test(text) && text.normalize('NFKC') === text && !/^\p{M}/u.test(text) &&
    !UNUSABLE.test(text.replace(JOINERS, '')) && !CAPITALS.test(text.replace(CHEROKEE, ''))
}

/**
 * Whether `label`, lowercase, is an `xn--` label a name may hold: its Punycode decodes, to a text IDNA would leave as it is, and that text encodes to the
 * same label again. It does not hold a label to the rules of right-to-left scripts or of joiners in their place, which a URL parser does.
 */
export function isALabel (label: string): boolean {
  if (!label.startsWith('xn--')) return false
  const text = decoded(label.slice(4))
  return text !== undefined && isIdnaText(text) && encoded(Array.from(text, (letter) => letter.codePointAt(0) as number)) === label.slice(4)
}
