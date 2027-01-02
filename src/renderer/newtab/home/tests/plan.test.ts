import { describe, expect, it } from 'vitest'
import { dockRoom, planPanel, planScreens, type Group } from '../plan.js'

const groups = (...sizes: number[]): Array<Group<number>> => sizes.map((size, index) => ({ name: String(index), apps: Array.from({ length: size }, (_, n) => n) }))
const shown = (plan: ReturnType<typeof planScreens<number>>): number => plan.screens.flat().reduce((sum, group) => sum + group.apps.length, 0)

describe('planScreens', () => {
  it('shows 47 apps in ten groups on one screen of a full-size window', () => {
    const plan = planScreens(groups(5, 6, 6, 5, 4, 4, 5, 6, 6, 3), { width: 1840, height: 750 }, 100, 44)
    expect(plan.screens.length).toBe(1)
    expect(plan).toMatchObject({ across: 3, columns: 5 })
    expect(shown(plan)).toBe(50)
  })

  it('goes on sideways when there are more, and shows every one', () => {
    const many = groups(10, 13, 12, 9, 10, 9, 8, 11, 7, 3)
    const plan = planScreens(many, { width: 1840, height: 750 }, 100, 44)
    expect(plan.screens.length).toBe(2)
    expect(shown(plan)).toBe(92)
  })

  it('holds them all in a small laptop window and beside a side panel', () => {
    for (const room of [{ width: 1286, height: 424 }, { width: 340, height: 480 }, { width: 120, height: 200 }]) {
      const plan = planScreens(groups(5, 6, 6, 5, 4), room, 88, 28)
      expect(shown(plan), JSON.stringify(room)).toBe(26)
      expect(plan.columns * plan.across * 88, JSON.stringify(room)).toBeLessThanOrEqual(Math.max(room.width, 88))
    }
  })

  it('leaves out a group with nothing in it', () => {
    expect(planScreens(groups(2, 0, 1), { width: 1840, height: 750 }, 100, 44).screens.flat().length).toBe(2)
  })
})

describe('planPanel', () => {
  it('is as short as its longest group allows, in two tiers', () => {
    expect(planPanel(6, 700)).toEqual({ tiers: 2, rows: 6 })
    expect(planPanel(20, 700).rows).toBeLessThan(20)
  })

  it('is one tier in a short window', () => {
    expect(planPanel(6, 300)).toEqual({ tiers: 1, rows: 6 })
    expect(planPanel(6, 60).rows).toBe(2)
  })
})

describe('dockRoom', () => {
  it('leaves the small buttons their room beside it, and takes the width in a narrow window', () => {
    expect([1920, 1366, 1024, 420, 180].map((width) => dockRoom(width, 110))).toEqual([16, 12, 8, 3, 1])
    expect(1366 - (12 * 74 + 110)).toBeGreaterThanOrEqual(2 * 150)
  })
})
