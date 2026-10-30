// The words for what the block lists of the Web3 Score providers cancelled for a page (docs/architecture/web3-score-provider.md
// section Block lists): one line of the site info. Pure.

/** "Blocked 3 requests (Web3 Score block lists)"; undefined when nothing was blocked, so the line is not drawn. */
export function blockedLine (count: number | undefined): string | undefined {
  if (count === undefined || count < 1) return undefined
  return `Blocked ${String(count)} ${count === 1 ? 'request' : 'requests'} (Web3 Score block lists)`
}

/** What a provider's row in Scores says of its block list beside the switch; undefined before the provider was asked. */
export function listNote (status: { readonly kind: 'held', readonly rules: number } | { readonly kind: 'none' | 'unusable' | 'unreachable' } | undefined): string | undefined {
  switch (status?.kind) {
    case undefined: return undefined
    case 'held': return `${status.rules.toLocaleString('en-US')} ${status.rules === 1 ? 'rule' : 'rules'}`
    case 'none': return 'none published'
    case 'unusable': return 'cannot be used'
    case 'unreachable': return 'could not be read'
  }
}
