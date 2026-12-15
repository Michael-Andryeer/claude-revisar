import { useEffect, useRef } from 'react'

export type ShortcutAction =
  | 'next-file'
  | 'prev-file'
  | 'next-change'
  | 'prev-change'
  | 'toggle-reviewed'
  | 'comment-line'
  | 'comment-file'
  | 'toggle-mode'
  | 'next-task'
  | 'prev-task'
  | 'send'
  | 'help'
  | 'dismiss'

export type KeyLike = {
  key: string
  ctrlKey?: boolean
  metaKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  target?: EventTarget | null
}

export type ShortcutHandlers = Partial<Record<ShortcutAction, (() => void) | undefined>>

export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['j', 'k'], label: 'Próximo / anterior arquivo' },
  { keys: [']', '['], label: 'Próxima / anterior mudança no diff' },
  { keys: ['r'], label: 'Marca ou desmarca revisado (e avança se marcou)' },
  { keys: ['c'], label: 'Comenta a linha do cursor' },
  { keys: ['Shift', 'C'], label: 'Comenta o arquivo' },
  { keys: ['v'], label: 'Alterna lado a lado / unificado' },
  { keys: ['Alt', '↓', '↑'], label: 'Próxima / anterior tarefa' },
  { keys: ['Ctrl', 'Enter'], label: 'Envia os comentários da tarefa' },
  { keys: ['?'], label: 'Mostra ou esconde esta lista' },
]

const LETTERS: Record<string, ShortcutAction> = {
  j: 'next-file',
  k: 'prev-file',
  ']': 'next-change',
  '[': 'prev-change',
  r: 'toggle-reviewed',
  c: 'comment-line',
  v: 'toggle-mode',
}

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'])

const asElement = (target: EventTarget | null | undefined): Element | null =>
  target !== null && target !== undefined && typeof (target as Element).closest === 'function'
    ? (target as Element)
    : null

const isTextField = (element: Element) => {
  if (element.tagName === 'INPUT') {
    return !NON_TEXT_INPUTS.has(((element as HTMLInputElement).type || 'text').toLowerCase())
  }

  return element.tagName === 'TEXTAREA' || element.tagName === 'SELECT'
}

export const isTypingTarget = (target: EventTarget | null | undefined) => {
  const element = asElement(target)
  if (element === null) {
    return false
  }
  if (element.closest('.monaco-editor') !== null) {
    return element.closest('.find-widget, .monaco-inputbox, .rename-box') !== null
  }
  if (element.closest('[data-composer]') !== null) {
    return true
  }
  if (element.closest('[contenteditable]:not([contenteditable="false"])') !== null) {
    return true
  }

  return isTextField(element)
}

export const keyToAction = (event: KeyLike): ShortcutAction | null => {
  if (isTypingTarget(event.target)) {
    return null
  }
  const ctrl = event.ctrlKey === true || event.metaKey === true
  const alt = event.altKey === true
  const shift = event.shiftKey === true
  if (event.key === 'Enter') {
    return ctrl && !alt && !shift ? 'send' : null
  }
  if (alt) {
    if (ctrl || shift) {
      return null
    }

    return event.key === 'ArrowDown' ? 'next-task' : event.key === 'ArrowUp' ? 'prev-task' : null
  }
  if (ctrl) {
    return null
  }
  if (event.key === '?') {
    return 'help'
  }
  if (event.key === 'Escape') {
    return shift ? null : 'dismiss'
  }
  if (shift) {
    return event.key === 'C' || event.key === 'c' ? 'comment-file' : null
  }

  return LETTERS[event.key.length === 1 ? event.key.toLowerCase() : event.key] ?? null
}

export const useShortcuts = (handlers: ShortcutHandlers) => {
  const current = useRef(handlers)
  current.current = handlers

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) {
        return
      }
      const action = keyToAction(event)
      const handler = action === null ? undefined : current.current[action]
      if (handler === undefined) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      handler()
    }
    // Capture phase: the read-only Monaco editor owns the focused textarea and would otherwise see the key first.
    window.addEventListener('keydown', listener, true)

    return () => window.removeEventListener('keydown', listener, true)
  }, [])
}
