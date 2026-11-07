import { describe, expect, it } from 'vitest'
import { markGuardCss, TEXT } from '../mark-guard.js'

describe('markGuardCss', () => {
  const css = markGuardCss('oabc123')

  it('keeps the element drawn: shown, unfiltered, opaque, untransformed, clickable, with nothing cut away', () => {
    for (const declaration of ['display:inline-block', 'visibility:visible', 'overflow:hidden', 'filter:none', 'opacity:1', 'transform:none', 'clip-path:none', 'pointer-events:auto', 'mask-image:none', 'content-visibility:visible']) {
      expect(css, declaration).toContain(`${declaration}!important`)
    }
  })

  it('draws only the span the watcher made inside the element, and hides what the page put there', () => {
    expect(css).toContain('orivon-mark>:not([oabc123]){display:none!important}')
    expect(css).toContain('orivon-mark>[oabc123]{all:initial!important;display:block!important;')
  })

  it('gives the span the browser\'s text, so a page font, text fill, case, feature or spacing stops at the span and never reaches the label', () => {
    const rules = css.split('\n')
    const span = rules.find((rule) => rule.startsWith('orivon-mark>[oabc123]{')) ?? ''
    for (const declaration of ['font-family:system-ui,sans-serif', '-webkit-text-fill-color:currentcolor', 'text-transform:none', 'font-feature-settings:normal', 'letter-spacing:normal', '-webkit-text-security:none', 'text-shadow:none', '-webkit-text-stroke:0', 'font-variant:normal', 'text-indent:0']) {
      expect(TEXT, declaration).toContain(declaration)
    }
    for (const declaration of TEXT) {
      expect(span, declaration).toContain(`${declaration}!important`)
      expect(span.indexOf('all:initial!important'), declaration).toBeLessThan(span.indexOf(`${declaration}!important`))
    }
    expect(rules.filter((rule) => rule.includes('font-family')), 'only the span').toEqual([span])
  })

  it('names the font by generic keywords, which an @font-face of the page cannot redefine as it can a family\'s name', () => {
    const family = TEXT.find((declaration) => declaration.startsWith('font-family:')) ?? ''
    expect(family).toBe('font-family:system-ui,sans-serif')
    expect(family).not.toMatch(/["']/)
  })

  it('leaves the size the page chose a default, not a command, and never rewrites an ancestor', () => {
    expect(css).toMatch(/width:12rem;height:20px/)
    expect(css).toMatch(/\[size="s"\]\{[^}]*height:18px/)
    expect(css).not.toContain(':has(')
  })
})
