export type LineChangeLike = {
  originalStartLineNumber: number
  originalEndLineNumber: number
  modifiedStartLineNumber: number
  modifiedEndLineNumber: number
}

export type ChangeTarget = { anchor: number; originalLine: number; isDeletion: boolean }

const toTarget = (change: LineChangeLike): ChangeTarget => ({
  anchor: Math.max(1, change.modifiedStartLineNumber),
  originalLine: Math.max(1, change.originalStartLineNumber),
  isDeletion: change.modifiedEndLineNumber === 0,
})

export const pickChange = (
  changes: readonly LineChangeLike[],
  line: number,
  direction: 'next' | 'previous',
): ChangeTarget | null => {
  const targets = changes.map(toTarget)
  if (targets.length === 0) {
    return null
  }
  if (direction === 'next') {
    return targets.find(target => target.anchor > line) ?? targets[0] ?? null
  }

  return [...targets].reverse().find(target => target.anchor < line) ?? targets[targets.length - 1] ?? null
}
