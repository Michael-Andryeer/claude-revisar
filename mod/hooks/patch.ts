import { splitLines } from './text'

export type Hunk = {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: readonly string[]
}

export const reverseApply = (current: string, hunks: readonly Hunk[]): string | null => {
  const now = splitLines(current)
  const before: string[] = []
  let cursor = 0

  const ordered = [...hunks].sort((left, right) => left.newStart - right.newStart)
  for (const hunk of ordered) {
    const start = hunk.newLines === 0 ? hunk.newStart : hunk.newStart - 1
    if (start < cursor || start > now.length) {
      return null
    }
    before.push(...now.slice(cursor, start))
    cursor = start

    for (const line of hunk.lines) {
      const marker = line[0]
      const text = line.slice(1)
      if (marker === '\\') {
        continue
      }
      if (marker === '-') {
        before.push(text)
        continue
      }
      if ((marker !== ' ' && marker !== '+') || now[cursor] !== text) {
        return null
      }
      if (marker === ' ') {
        before.push(text)
      }
      cursor++
    }
  }
  before.push(...now.slice(cursor))

  if (before.length === 0) {
    return ''
  }
  const endsWithNewline = current === '' || /\n$/.test(current)

  return before.join('\n') + (endsWithNewline ? '\n' : '')
}
