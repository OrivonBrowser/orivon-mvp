import { describe, expect, it } from 'vitest'
import { PIN_UNAVAILABLE, createPin } from '../pin.js'

const pin = createPin({ refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }), unavailable: (words) => Object.assign(new Error(words), { code: 'unavailable' }), unsent: (words) => Object.assign(new Error(words), { code: 'unavailable', unsent: true }) })
const REFERENCE = 'ab'.repeat(32)

describe('pin on a node with no disk', () => {
  it('says in words that the node keeps no files, for a reference', async () => {
    await expect(pin.pin({}, REFERENCE)).rejects.toMatchObject({ code: 'unavailable', message: PIN_UNAVAILABLE, unsent: true })
    expect(PIN_UNAVAILABLE.length).toBeLessThanOrEqual(80)
  })

  it('still refuses text that is no reference, and lists nothing kept', async () => {
    await expect(pin.pin({}, 'not a reference')).rejects.toMatchObject({ code: 'invalid' })
    await expect(pin.unpin({}, 'not a reference')).rejects.toMatchObject({ code: 'invalid' })
    expect(await pin.unpin({}, REFERENCE)).toBe(false)
    expect(await pin.pins({})).toEqual([])
  })
})
