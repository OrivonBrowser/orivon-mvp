// How the review helper answers what a signature draws on the Nano X, against a scripted screen: the screens of a personal message as the
// Ethereum app 1.22.5 draws them (read from a real run), so nothing here needs Docker.
import { describe, expect, it } from 'vitest'
import { review } from '../speculos.ts'
import type { Button, RunningSpeculos } from '../speculos.ts'

const MESSAGE = [
  ['Ethereum', 'app is ready', 'Review message'],
  ['Message', 'Sign in to the ', 'exchange'],
  ['Sign message'],
  ['Reject message']
]

/** A Nano X whose screen moves to the next scripted one on each press, and that records the presses. */
function scripted (screens: string[][]): RunningSpeculos & { readonly presses: Button[] } {
  let at = 0
  const presses: Button[] = []
  return {
    name: 'scripted', address: '127.0.0.1', apdu: '127.0.0.1:9999', presses,
    press: async (button) => { presses.push(button); at = Math.min(at + 1, screens.length - 1) },
    screen: async () => screens[at] ?? [],
    logs: async () => '',
    stop: async () => {}
  }
}

describe('review', () => {
  it('presses right through the review and both on Sign to approve; a line of the message that starts with Sign is not the button', async () => {
    const nano = scripted(MESSAGE)
    const seen = await review(nano, 'approve', { settleMs: 5 })
    expect(nano.presses).toEqual(['right', 'right', 'both'])
    expect(seen.at(-1)).toEqual(['Sign message'])
  })

  it('goes on to Reject and presses both there to reject', async () => {
    const nano = scripted(MESSAGE)
    const seen = await review(nano, 'reject', { settleMs: 5 })
    expect(nano.presses).toEqual(['right', 'right', 'right', 'both'])
    expect(seen.at(-1)).toEqual(['Reject message'])
  })

  it('says what the device showed when there is nothing to answer', async () => {
    const nano = scripted([['Ethereum', 'app is ready']])
    await expect(review(nano, 'approve', { timeoutMs: 700, settleMs: 5 })).rejects.toThrow(/showed nothing to answer.*app is ready/)
    expect(nano.presses).toEqual([])
  })

  it('stops after 40 presses on a screen that never offers the button', async () => {
    const nano = scripted([['Review message'], ...Array.from({ length: 50 }, () => ['Message', 'again'])])
    await expect(review(nano, 'approve', { timeoutMs: 120_000, settleMs: 5 })).rejects.toThrow(/no screen to approve within 40 presses/)
    expect(nano.presses).toHaveLength(40)
  })
})
