import { describe, expect, it } from 'vitest'
import { pictureOf } from '../data-picture.js'

describe('the picture of a package', () => {
  it('is drawn only from a data URL of an image the vetting of an icon yields', () => {
    expect(pictureOf('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=')
    expect(pictureOf('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeDefined()
    for (const bad of [undefined, '', 'https://evil.example/x.png', 'data:text/html;base64,AAAA', 'data:image/png,AAAA', 'javascript:alert(1)', 'data:image/gif;base64,AAAA', 'data:image/png;base64,AAAA"onerror="x']) {
      expect(pictureOf(bad), String(bad)).toBeUndefined()
    }
  })
})
