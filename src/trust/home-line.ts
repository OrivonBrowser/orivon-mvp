// The home a Web3site names for itself, in words for the consent panels and the site info
// popup. Pure. Whether a judged level counts at that home is `domain-binding.ts`'s question.

/** The host of a canonical origin, or the empty string for text that is no URL. */
export function originHost (origin: string): string {
  try {
    return new URL(origin).hostname
  } catch {
    return ''
  }
}

/** What a Web3site says about where it lives, when that is somewhere other than here. */
export function homeLine (host: string, domain: string | undefined): string | undefined {
  return domain === undefined || domain === host ? undefined : `This Web3site names ${domain} as its home.`
}
