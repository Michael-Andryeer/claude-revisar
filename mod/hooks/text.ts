export const splitLines = (text: string): string[] => {
  if (text === '') {
    return []
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines[lines.length - 1] === '') {
    lines.pop()
  }

  return lines
}
