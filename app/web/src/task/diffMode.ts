import { useCallback, useState } from 'react'

export type DiffMode = 'split' | 'unified'

const MODE_KEY = 'revisar:modo-diff'

const readMode = (): DiffMode => {
  try {
    return localStorage.getItem(MODE_KEY) === 'unified' ? 'unified' : 'split'
  } catch {
    return 'split'
  }
}

export const useDiffMode = () => {
  const [mode, setMode] = useState<DiffMode>(readMode)

  const change = useCallback((next: DiffMode) => {
    setMode(next)
    try {
      localStorage.setItem(MODE_KEY, next)
    } catch {
      return
    }
  }, [])

  return [mode, change] as const
}
