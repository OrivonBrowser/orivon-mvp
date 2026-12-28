import { describe, expect, it } from 'vitest'
import { PartitionSlots } from '../partition-slots.js'

/** A read that runs until it is answered or fails. */
function reads (slots: PartitionSlots) {
  const open: { site: string, answer: () => void, fail: () => void }[] = []
  const done: Promise<unknown>[] = []
  return {
    ask (site: string, count: number): void {
      for (let index = 0; index < count; index++) {
        done.push(slots.run(async () => await new Promise<void>((resolve, reject) => {
          const read = {
            site,
            answer: () => { open.splice(open.indexOf(read), 1); resolve() },
            fail: () => { open.splice(open.indexOf(read), 1); reject(new Error('no answer')) }
          }
          open.push(read)
        }), undefined, site).catch(() => undefined))
      }
    },
    running: (site: string): number => open.filter((read) => read.site === site).length,
    async answer (site: string): Promise<void> { open.find((read) => read.site === site)!.answer(); await settle() },
    async fail (site: string): Promise<void> { open.find((read) => read.site === site)!.fail(); await settle() }
  }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

describe('a gateway\'s slots, shared by partition', () => {
  it('gives a site that is alone every slot once its reads are answered', async () => {
    const node = reads(new PartitionSlots(6, 4))
    node.ask('a', 20)
    await settle()
    expect(node.running('a')).toBe(4)
    await node.answer('a')
    expect(node.running('a')).toBe(6)
  })

  it('lends nothing where the share is the most a site ever holds', async () => {
    const node = reads(new PartitionSlots(6, 4, false))
    node.ask('a', 20)
    await settle()
    await node.answer('a')
    expect(node.running('a')).toBe(4)
  })

  it('holds a site whose reads get no answer to its share, so another starts at once', async () => {
    const node = reads(new PartitionSlots(6, 4))
    node.ask('a', 20)
    node.ask('b', 2)
    await settle()
    expect(node.running('a')).toBe(4)
    expect(node.running('b')).toBe(2)
  })

  it('takes the slots a site borrowed back once its reads stop being answered', async () => {
    const node = reads(new PartitionSlots(6, 4))
    node.ask('a', 20)
    await settle()
    await node.answer('a')
    await node.fail('a')
    expect(node.running('a')).toBe(5)
    await node.fail('a')
    expect(node.running('a')).toBe(4)
  })

  it('hands the slots that come free to a site that asks while another holds them all, until both have as many', async () => {
    const node = reads(new PartitionSlots(6, 4))
    node.ask('a', 40)
    await settle()
    await node.answer('a')
    node.ask('b', 40)
    await settle()
    expect(node.running('b')).toBe(0)
    for (const expected of [1, 2, 3]) {
      await node.answer('a')
      expect(node.running('b')).toBe(expected)
    }
    await node.answer('a')
    await node.answer('b')
    expect([node.running('a'), node.running('b')]).toEqual([3, 3])
  })

  it('never holds a request made for no partition to a share', async () => {
    const slots = new PartitionSlots(6, 4)
    let running = 0
    for (let index = 0; index < 8; index++) void slots.run(async () => { running++; await new Promise(() => {}) })
    await settle()
    expect(running).toBe(6)
  })

  it('gives up a waiting request whose caller leaves', async () => {
    const slots = new PartitionSlots(1, 1)
    void slots.run(async () => await new Promise(() => {}), undefined, 'a')
    const leaving = new AbortController()
    const waiting = slots.run(async () => 'ran', leaving.signal, 'a')
    leaving.abort(new Error('left'))
    await expect(waiting).rejects.toThrow('left')
  })

  it('lets a task in front go before one behind, whether or not it names a partition', async () => {
    const behind = { behind: true }
    for (const partition of [undefined, 'a']) {
      const slots = new PartitionSlots(1, 1)
      const order: string[] = []
      const gates = new Map<string, () => void>()
      const run = async (name: string, claim?: { behind: boolean }): Promise<void> => await slots.run(async () => {
        order.push(name)
        await new Promise<void>((resolve) => { gates.set(name, resolve) })
      }, undefined, partition, claim)
      const runs = [run('first'), run('later', behind), run('front')]
      await settle()
      gates.get('first')!()
      await settle()
      expect(order, String(partition)).toEqual(['first', 'front'])
      gates.get('front')!()
      await settle()
      gates.get('later')!()
      await Promise.all(runs)
      expect(order, String(partition)).toEqual(['first', 'front', 'later'])
    }
  })

  it('forgets a partition once nothing of it runs or waits', async () => {
    const slots = new PartitionSlots(3, 1)
    for (let i = 0; i < 50; i++) await slots.run(async () => {}, undefined, `p${String(i)}`)
    expect((slots as unknown as { lines: Map<string, unknown> }).lines.size).toBe(0)
  })

  it('refuses a share that is not a slot', () => {
    expect(() => new PartitionSlots(4, 0)).toThrow('at least one slot')
    expect(() => new PartitionSlots(4, 1.5)).toThrow('at least one slot')
  })
})
