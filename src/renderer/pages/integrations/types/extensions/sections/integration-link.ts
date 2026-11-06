// A details section that links to the extension's own page in the registry, where the codes it holds, who answers each,
// what uses it and its updates and health are kept.
import { h } from '../../../../shared/dom.js'
import { pathFor as integrationsPathFor } from '../../../router.js'
import type { DetailSection } from '../types.js'

export const integrationLinkSection: DetailSection = {
  id: 'integration',
  title: 'Permissions and uses',
  order: 12,
  render: (details, ctx) => {
    const part = details.parts['integration'] as { rowId?: unknown } | undefined
    if (typeof part?.rowId !== 'string') return null
    const href = integrationsPathFor({ view: 'entry', id: part.rowId })
    return h('div', { className: 'ext-page-link' }, h('div', { className: 'detail-row' },
      h('span', { className: 'detail-label', textContent: 'Codes it uses, what uses it, updates and health' }),
      h('span', { className: 'detail-value' }, h('a', {
        className: 'link-btn',
        href,
        textContent: 'Open its Integrations page',
        onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
      }))))
  }
}
