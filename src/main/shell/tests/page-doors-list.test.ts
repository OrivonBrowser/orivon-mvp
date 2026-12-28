import { afterEach, describe, expect, it, vi } from 'vitest'
import { PAGE_DOORS_CHANNEL } from '../../channels.js'

const ipcOn = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ ipcMain: { on: ipcOn } }))
const { installPageDoorsList, pageDoorsFor, providePageDoors } = await import('../page-doors-list.js')

const DOOR = { name: 'fixture', title: 'Fixture', icon: '', methods: ['sign'], failure: 'throws' as const, declined: { code: 1 }, absent: { code: 2 } }

interface Sent { sender: unknown, senderFrame: unknown, returnValue?: unknown }
/** What a page's top frame sends, as main sees it. */
function fromTopFrame (origin = 'https://dapp.example'): Sent {
  const frame = { origin }
  return { sender: { isDestroyed: () => false, mainFrame: frame }, senderFrame: frame }
}

function listener (): (event: Sent) => void {
  ipcOn.mockClear()
  installPageDoorsList.install({} as never, {} as never, {} as never, {} as never)
  expect(ipcOn).toHaveBeenCalledExactlyOnceWith(PAGE_DOORS_CHANNEL, expect.any(Function))
  return ipcOn.mock.calls[0]?.[1] as (event: Sent) => void
}

afterEach(() => { providePageDoors(undefined); vi.restoreAllMocks() })

describe('the list a document asks for', () => {
  it('is the one in force when it asks, so a page after a change has the new names', () => {
    let doors = [DOOR]
    providePageDoors(() => doors)
    expect(pageDoorsFor(fromTopFrame() as never)).toEqual([DOOR])
    doors = [DOOR, { ...DOOR, name: 'added' }]
    expect(pageDoorsFor(fromTopFrame() as never).map((door) => door.name)).toEqual(['fixture', 'added'])
  })

  it('goes to the top frame of a page, a blank one among them, and to no other sender', () => {
    providePageDoors(() => [DOOR])
    expect(pageDoorsFor(fromTopFrame('null') as never)).toEqual([DOOR])
    const top = fromTopFrame()
    expect(pageDoorsFor({ ...top, senderFrame: { origin: 'https://frame.example' } } as never)).toEqual([])
    expect(pageDoorsFor({ ...top, senderFrame: null } as never)).toEqual([])
    expect(pageDoorsFor({ ...top, sender: { isDestroyed: () => true, mainFrame: top.senderFrame } } as never)).toEqual([])
  })
})

describe('the answer', () => {
  it('is given at once, with no door where none is provided', () => {
    const answer = listener()
    const event = fromTopFrame()
    answer(event)
    expect(event.returnValue).toEqual([])
    providePageDoors(() => [DOOR])
    answer(event)
    expect(event.returnValue).toEqual([DOOR])
  })

  it('is given whatever goes wrong: a document that is not answered never runs', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    providePageDoors(() => { throw new Error('no registry') })
    const event = fromTopFrame()
    listener()(event)
    expect(event.returnValue).toEqual([])
    expect(error).toHaveBeenCalledOnce()
  })
})
