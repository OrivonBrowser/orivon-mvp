// What a channel says of a `forget` it sent: delivered only once the page's handler said it received it, never when the host exits first.
import { describe, expect, it } from 'vitest'
import { rig } from './channel-fakes.js'

const sentForgets = (sent: ReadonlyArray<{ readonly type: string }>): Array<{ readonly type: string, readonly id: number, readonly partitions: readonly string[] }> => sent.filter((message) => message.type === 'forget') as never

describe('a forget the channel sends', () => {
  it('settles true when the page says its handler received it, and not before', async () => {
    const { channel, sent } = rig()
    const pending = channel.forget(['a', 'b'])
    let settled: boolean | undefined
    void Promise.resolve(pending).then((heard) => { settled = heard })
    await Promise.resolve()
    expect(settled).toBeUndefined()
    const [message] = sentForgets(sent)
    expect(message?.partitions).toEqual(['a', 'b'])
    channel.receive({ type: 'forgot', id: message?.id })
    await Promise.resolve()
    expect(settled).toBe(true)
  })

  it('settles false when the host exits before its page received it, so it stays owed', async () => {
    const { channel } = rig()
    const pending = channel.forget(['a'])
    channel.close()
    expect(await pending).toBe(false)
  })

  it('ignores an acknowledgement for a forget it never sent, and one it already had', () => {
    const { channel, sent } = rig()
    void channel.forget(['a'])
    const [message] = sentForgets(sent)
    expect(() => { channel.receive({ type: 'forgot', id: 9999 }); channel.receive({ type: 'forgot', id: message?.id }); channel.receive({ type: 'forgot', id: message?.id }) }).not.toThrow()
  })
})
