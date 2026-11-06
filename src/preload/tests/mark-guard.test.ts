import { describe, expect, it } from 'vitest'
import { markGuardCss } from '../mark-guard.js'

describe('markGuardCss', () => {
  const css = markGuardCss('oabc123')

  it('keeps the element drawn: shown, unfiltered, opaque, untransformed, clickable, with nothing cut away', () => {
    for (const declaration of ['display:inline-block', 'visibility:visible', 'overflow:hidden', 'filter:none', 'opacity:1', 'transform:none', 'clip-path:none', 'pointer-events:auto', 'mask-image:none', 'content-visibility:visible']) {
      expect(css, declaration).toContain(`${declaration}!important`)
    }
  })

  it('draws only the span the watcher made inside the element, and hides what the page put there', () => {
    expect(css).toContain('orivon-mark>:not([oabc123]){display:none!important}')
    expect(css).toContain('orivon-mark>[oabc123]{display:block!important;')
  })

  it('leaves the size the page chose a default, not a command, and never rewrites an ancestor', () => {
    expect(css).toMatch(/width:12rem;height:20px/)
    expect(css).toMatch(/\[size="s"\]\{[^}]*height:18px/)
    expect(css).not.toContain(':has(')
  })
})
