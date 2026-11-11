import { describe, expect, it } from 'vitest'
import { MAX_FACTS, normaliseSpec } from '../../shell/question/question-spec.js'
import { ASK_BEFORE_ANNOUNCE, NOT_NOW, PREVIEW_LINK, PUBLISH, TITLE, addressLine, yesSheet } from '../yes-sheet.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const LINKABLE = 'Linkable: every site you publish from this browser is announced under one identity, and the relay sees every visitor'

describe('the sheet that asks for the person\'s yes', () => {
  it('names the site in the panel\'s header and the folder only in its short form', () => {
    const spec = yesSheet(CID, 'garden.example')
    expect(spec.title).toBe(TITLE)
    expect(spec.origin).toBe('garden.example')
    expect(spec.facts).toContain(`Folder: ${CID.slice(0, 8)}...${CID.slice(-6)}`)
    expect(JSON.stringify(spec)).not.toContain(CID)
  })

  it('says where the folder is reachable and that the announce cannot be taken back', () => {
    const facts = (yesSheet(CID, 'garden.example').facts ?? []).join('\n')
    expect(facts).toContain('Reachable: from this computer, through the relay you set')
    expect(facts).toContain('It cannot be taken back')
  })

  it('names the pinning service a copy is kept at, and says the person pays it, only when one is connected', () => {
    const without = yesSheet(CID, 'garden.example')
    expect(without.message).not.toMatch(/pinning service/)
    expect((without.facts ?? []).join('\n')).not.toContain('A copy is kept at')
    const spec = yesSheet(CID, 'garden.example', 'pins.example')
    expect(spec.message).toContain('Your pinning service will also be asked to keep a copy')
    expect(spec.facts).toContain('Reachable: from this computer, through the relay you set, while Orivon is running. A copy is kept at pins.example, your pinning service: it holds everything in this folder, and you pay it')
    expect(spec.facts?.at(-1)).toMatch(/cannot be taken back/)
    expect(spec.facts?.length).toBeLessThanOrEqual(MAX_FACTS)
    expect(normaliseSpec(spec).facts).toEqual(spec.facts)
  })

  it('says that every site published from this browser can be linked to the others, and that the relay sees every visitor', () => {
    const facts = yesSheet(CID, 'garden.example').facts ?? []
    expect(facts).toContain(LINKABLE)
    expect(LINKABLE).toBe('Linkable: every site you publish from this browser is announced under one identity, and the relay sees every visitor')
  })

  it('keeps every line the panel draws: none is cut for want of room', () => {
    const spec = yesSheet(CID, 'garden.example')
    expect(spec.facts?.length).toBeLessThanOrEqual(MAX_FACTS)
    expect(normaliseSpec(spec).facts).toEqual(spec.facts)
  })

  it('carries the link that opens the preview of the folder', () => {
    expect(yesSheet(CID, 'garden.example').link).toBe(PREVIEW_LINK)
  })

  it('offers Not now first and in focus, and Publish guarded, with Not now as the way out', () => {
    const spec = yesSheet(CID, 'garden.example')
    expect(spec.buttons).toEqual(['Not now', 'Publish'])
    expect(spec.buttons[NOT_NOW]).toBe('Not now')
    expect(spec.buttons[PUBLISH]).toBe('Publish')
    expect(spec.focus).toBe(NOT_NOW)
    expect(spec.cancelId).toBe(NOT_NOW)
    expect(spec.guarded).toEqual([PUBLISH])
    expect(spec.warning).toBe(true)
  })

  it('draws no header when the asker has no origin', () => {
    expect(yesSheet(CID, undefined)).not.toHaveProperty('origin')
  })

  it('is a question the panel accepts, link included', () => {
    const normal = normaliseSpec(yesSheet(CID, 'garden.example'))
    expect(normal.link).toBe(PREVIEW_LINK)
    expect(normal.buttons).toEqual(['Not now', 'Publish'])
  })

  it('is on', () => {
    expect(ASK_BEFORE_ANNOUNCE).toBe(true)
  })

  describe('whose address visitors and the network see', () => {
    it('says before publishing, for a site reached through the router\'s port, that visitors and the network see this computer\'s public internet address, and what a relay does', () => {
      const spec = yesSheet(CID, 'garden.example', undefined, { relay: false, port: true })
      expect(spec.detail).toBe("Visitors and the network will see this computer's public internet address. A relay you name in Settings hides it from visitors, and sees it itself.")
      expect(spec.facts?.join('\n')).toContain('Reachable: from this computer, directly once your router opens a port for it, while Orivon is running')
      expect(spec.facts).toContain('Linkable: every site you publish from this browser is announced under one identity')
    })

    it('says the relay the person named hides the address from the visitors who come through it, and sees it itself', () => {
      const spec = yesSheet(CID, 'garden.example', undefined, { relay: true, port: true })
      expect(spec.detail).toContain("this computer's public internet address")
      expect(spec.detail).toContain('The relay you set hides it from the visitors who come through it, and sees it itself.')
      expect(spec.facts?.join('\n')).toContain('directly once your router opens a port for it, or through the relay you set')
      expect(spec.facts).toContain('Linkable: every site you publish from this browser is announced under one identity, and the relay sees every visitor')
    })

    it('says, when the router opens no port, that a hole is punched in it, and the address line is the same', () => {
      const spec = yesSheet(CID, 'garden.example', undefined, { relay: false, port: true, punch: true })
      expect(spec.facts?.join('\n')).toContain('Reachable: from this computer, directly, through a port your router opens or, when it opens none, a hole punched in it, while Orivon is running')
      expect(spec.detail).toBe(yesSheet(CID, 'garden.example', undefined, { relay: false, port: true }).detail)
      expect(yesSheet(CID, 'garden.example', undefined, { relay: true, port: true, punch: true }).facts?.join('\n')).toContain('a hole punched in it, or through the relay you set')
    })

    it('says nothing of a hole when no port is wanted, whatever the build can do', () => {
      const spec = yesSheet(CID, 'garden.example', undefined, { relay: true, port: false, punch: true })
      expect(spec.facts?.join('\n')).toContain('Reachable: from this computer, through the relay you set')
      expect(spec.facts?.join('\n')).not.toMatch(/hole/)
    })

    it('says a relay alone shows visitors no address of this computer, but shows it to the relay', () => {
      const spec = yesSheet(CID, 'garden.example', undefined, { relay: true, port: false })
      expect(spec.detail).toBe("Visitors do not see this computer's internet address, but the relay you set does, and every visit.")
      expect(addressLine({ relay: true, port: false })).toBe(spec.detail)
    })

    it('keeps every line the panel draws for each way of being reached, and the address line within the room a detail has', () => {
      for (const ways of [{ relay: true, port: false }, { relay: false, port: true }, { relay: true, port: true }, { relay: false, port: true, punch: true }, { relay: true, port: true, punch: true }]) {
        const spec = yesSheet(CID, 'garden.example', 'pins.example', ways)
        expect(spec.facts?.length).toBeLessThanOrEqual(MAX_FACTS)
        const cleaned = normaliseSpec(spec)
        expect(cleaned.facts).toEqual(spec.facts)
        expect(cleaned.detail).toBe(spec.detail)
      }
    })
  })
})
