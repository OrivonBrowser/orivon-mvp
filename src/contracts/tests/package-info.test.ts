import { describe, expect, it } from 'vitest'
import type { Manifest, PackageInfo } from '../manifest.js'

// What a package's block says of the page that draws it. These fail to compile when a member stops allowing what a package writes, or starts allowing what it must not.
const DRAWN_BY_A_DECLARATION: PackageInfo = { gui: 'gui.html', guiHost: 'node' }
const DRAWN_BY_THE_FIRST_HOST: PackageInfo = { gui: 'gui.html' }
// @ts-expect-error the declaration that draws the page is named by its id, a text
const NAMED_BY_A_NUMBER: PackageInfo = { gui: 'gui.html', guiHost: 7 }
// @ts-expect-error a page is drawn by one declaration, not a list of them
const NAMED_BY_A_LIST: PackageInfo = { gui: 'gui.html', guiHost: ['node', 'reader'] }

describe('the package block names the declaration that draws its page', () => {
  it('is a member of the block, beside the page', () => {
    const manifest: Pick<Manifest, 'package'> = { package: DRAWN_BY_A_DECLARATION }
    expect(manifest.package?.guiHost).toBe('node')
    expect(DRAWN_BY_THE_FIRST_HOST.guiHost).toBeUndefined()
  })

  it('has no other spelling the loader would have to read', () => {
    expect(Object.keys(DRAWN_BY_A_DECLARATION).sort()).toEqual(['gui', 'guiHost'])
    expect([NAMED_BY_A_NUMBER, NAMED_BY_A_LIST]).toHaveLength(2)
  })
})
