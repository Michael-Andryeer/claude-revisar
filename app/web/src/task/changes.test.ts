import { describe, expect, it } from 'vitest'

import { pickChange } from './changes.ts'

const change = (modifiedStart: number, modifiedEnd: number, originalStart = modifiedStart) => ({
  originalStartLineNumber: originalStart,
  originalEndLineNumber: originalStart,
  modifiedStartLineNumber: modifiedStart,
  modifiedEndLineNumber: modifiedEnd,
})

describe('pickChange', () => {
  const changes = [change(4, 6), change(10, 0, 12), change(20, 22)]

  it('goes to the next change after the cursor and wraps to the first', () => {
    expect(pickChange(changes, 1, 'next')?.anchor).toBe(4)
    expect(pickChange(changes, 4, 'next')?.anchor).toBe(10)
    expect(pickChange(changes, 25, 'next')?.anchor).toBe(4)
  })

  it('goes to the previous change and wraps to the last', () => {
    expect(pickChange(changes, 15, 'previous')?.anchor).toBe(10)
    expect(pickChange(changes, 4, 'previous')?.anchor).toBe(20)
  })

  it('flags pure deletions with their original line', () => {
    expect(pickChange(changes, 5, 'next')).toEqual({ anchor: 10, originalLine: 12, isDeletion: true })
  })

  it('returns null without changes', () => {
    expect(pickChange([], 1, 'next')).toBeNull()
  })
})
