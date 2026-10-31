// Whether a Web3 Score provider's judged level counts at the name a page is shown at: it counts
// at a name the evaluation lists, at the content's own address, and in developer mode. Pure: the
// caller hands over the evaluation's names and where the page is shown.

/** An ASCII host name: two or more labels of a-z, 0-9 and "-", none starting or ending with "-". */
const HOST_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPNS_KEY = /^k51[0-9a-z]{50,70}$/
const IPNS_SCHEME = 'ipns://'
const MAX_HOST_LENGTH = 253

/**
 * A host whose last label is not all digits, which keeps IPv4 literals out, and is neither
 * `localhost` nor `orivon`, which are the loopback and internal origins no provider judges.
 */
function isHost (host: string): boolean {
  return host.length <= MAX_HOST_LENGTH && HOST_NAME.test(host) &&
    !/(^|\.)[0-9]+$/.test(host) && !/(^|\.)(orivon|localhost)$/.test(host)
}

/**
 * The form a provider lists a name in, or undefined for any other text. Only ASCII capitals are
 * lowercased: a full Unicode lowercase would turn the Kelvin sign into a "k".
 */
export function canonicalScoreName (text: string): string | undefined {
  const name = text.replace(/[A-Z]+/g, (capitals) => capitals.toLowerCase())
  if (!name.startsWith(IPNS_SCHEME)) return isHost(name) ? name : undefined
  const rest = name.slice(IPNS_SCHEME.length)
  return IPNS_KEY.test(rest) || isHost(rest) ? name : undefined
}

/** Where a page is shown, as far as a judged level is concerned. */
export type ShownAt =
  | { readonly kind: 'name', readonly name: string }
  | { readonly kind: 'own-address' }
  | { readonly kind: 'developer-mode' }
  | { readonly kind: 'unnamed' }

export type NameBinding = 'listed' | 'own-address' | 'developer-mode' | 'unlisted'

/** `names` are the canonical names an evaluation lists. */
export function nameBinding (names: readonly string[], at: ShownAt): NameBinding {
  switch (at.kind) {
    case 'own-address': return 'own-address'
    case 'developer-mode': return 'developer-mode'
    case 'unnamed': return 'unlisted'
    case 'name': {
      const name = canonicalScoreName(at.name)
      return name !== undefined && names.includes(name) ? 'listed' : 'unlisted'
    }
  }
}

export function judgedLevelCountsAt (binding: NameBinding): boolean {
  return binding !== 'unlisted'
}

/** A list of names with at least one entry. */
export type ListedNames = readonly [string, ...string[]]

export function hasListedNames (names: readonly string[]): names is ListedNames {
  return names.length > 0
}

/**
 * Why a provider's judgement is not counted at this address, in words for the Web3 Score page:
 * by the names it lists, or, when it lists none, by the content's own address.
 */
export function judgedElsewhereNote (provider: string, names: ListedNames): string
export function judgedElsewhereNote (provider: string, names: readonly [], ownAddress: string): string
export function judgedElsewhereNote (provider: string, names: readonly string[], ownAddress?: string): string {
  const where = names.length === 0
    ? `only at their own address, ${ownAddress ?? ''},`
    : `for ${names.join(', ')}, not for this address,`
  return `${provider} judged these files ${where} so the judged level is not counted here and the level shown is what this browser observed.`
}

/** Why a judgement is not counted at this address when the evaluation lists names this client cannot read. */
export function unusableNamesNote (provider: string): string {
  return `${provider} judged these files for names this version of Orivon cannot read, so the judged level is not counted here and the level shown is what this browser observed.`
}

export function developerModeNote (): string {
  return 'Counted here because this local site runs in developer mode.'
}
