import { describe, expect, it } from 'vitest'
import { MIN_PAGE_WINDOW_HEIGHT, MIN_PAGE_WINDOW_WIDTH, clampToArea, pageWindowBounds, parseFeatures } from '../features.js'

const area = { x: 0, y: 0, width: 1920, height: 1080 }

describe('parseFeatures', () => {
  it('reads size and place under both spellings and ignores the rest', () => {
    expect(parseFeatures('popup,width=420, height=300,screenX=10,top=20,noopener')).toEqual({ width: 420, height: 300, x: 10, y: 20 })
  })
})

describe('pageWindowBounds', () => {
  it('adds the bar above the asked page height and centres a window that names no place', () => {
    expect(pageWindowBounds('width=600,height=400', area, 40)).toEqual({ x: 660, y: 320, width: 600, height: 440 })
  })

  it('keeps a window asked for off screen, huge or tiny wholly on screen and readable', () => {
    expect(clampToArea({ x: -5000, y: 9000, width: 1, height: 1 }, area)).toEqual({ x: 0, y: 1080 - MIN_PAGE_WINDOW_HEIGHT, width: MIN_PAGE_WINDOW_WIDTH, height: MIN_PAGE_WINDOW_HEIGHT })
    expect(clampToArea({ x: 50, y: 50, width: 99999, height: 99999 }, area)).toEqual(area)
  })
})
