// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { keyToAction, useShortcuts } from './useShortcuts.ts'
import type { ShortcutHandlers } from './useShortcuts.ts'

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

const mount = (html: string, selector: string) => {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)

  return host.querySelector(selector)
}

describe('keyToAction', () => {
  it('maps the plan shortcuts', () => {
    expect(keyToAction({ key: 'j' })).toBe('next-file')
    expect(keyToAction({ key: 'k' })).toBe('prev-file')
    expect(keyToAction({ key: ']' })).toBe('next-change')
    expect(keyToAction({ key: '[' })).toBe('prev-change')
    expect(keyToAction({ key: 'r' })).toBe('toggle-reviewed')
    expect(keyToAction({ key: 'c' })).toBe('comment-line')
    expect(keyToAction({ key: 'C', shiftKey: true })).toBe('comment-file')
    expect(keyToAction({ key: 'v' })).toBe('toggle-mode')
    expect(keyToAction({ key: 'ArrowDown', altKey: true })).toBe('next-task')
    expect(keyToAction({ key: 'ArrowUp', altKey: true })).toBe('prev-task')
    expect(keyToAction({ key: 'Enter', ctrlKey: true })).toBe('send')
    expect(keyToAction({ key: '?', shiftKey: true })).toBe('help')
    expect(keyToAction({ key: 'Escape' })).toBe('dismiss')
  })

  it('treats caps lock letters like lowercase', () => {
    expect(keyToAction({ key: 'J' })).toBe('next-file')
  })

  it('leaves browser and editor combinations alone', () => {
    expect(keyToAction({ key: 'r', ctrlKey: true })).toBeNull()
    expect(keyToAction({ key: 'c', ctrlKey: true })).toBeNull()
    expect(keyToAction({ key: 'Enter' })).toBeNull()
    expect(keyToAction({ key: 'ArrowDown' })).toBeNull()
    expect(keyToAction({ key: 'J', shiftKey: true })).toBeNull()
    expect(keyToAction({ key: 'x' })).toBeNull()
  })

  it('ignores keys typed in text fields, selects, contenteditable and the comment composer', () => {
    const input = mount('<input type="text" />', 'input')
    const select = mount('<select><option>a</option></select>', 'select')
    const editable = mount('<div contenteditable="true"><span>x</span></div>', 'span')
    const composer = mount('<textarea data-composer></textarea>', 'textarea')

    expect(keyToAction({ key: 'j', target: input })).toBeNull()
    expect(keyToAction({ key: 'j', target: select })).toBeNull()
    expect(keyToAction({ key: 'j', target: editable })).toBeNull()
    expect(keyToAction({ key: 'j', target: composer })).toBeNull()
    expect(keyToAction({ key: 'Enter', ctrlKey: true, target: composer })).toBeNull()
  })

  it('still handles keys on checkboxes and buttons', () => {
    const checkbox = mount('<input type="checkbox" />', 'input')
    const button = mount('<button>ok</button>', 'button')

    expect(keyToAction({ key: 'j', target: checkbox })).toBe('next-file')
    expect(keyToAction({ key: 'r', target: button })).toBe('toggle-reviewed')
  })

  it('handles keys typed in the read-only Monaco editor but not in its find widget', () => {
    const inputArea = mount('<div class="monaco-editor"><textarea class="inputarea"></textarea></div>', 'textarea')
    const find = mount(
      '<div class="monaco-editor"><div class="find-widget"><div class="monaco-inputbox"><textarea></textarea></div></div></div>',
      'textarea',
    )

    expect(keyToAction({ key: ']', target: inputArea })).toBe('next-change')
    expect(keyToAction({ key: 'c', target: inputArea })).toBe('comment-line')
    expect(keyToAction({ key: 'j', target: find })).toBeNull()
  })
})

const Harness = ({ handlers }: { handlers: ShortcutHandlers }) => {
  useShortcuts(handlers)

  return (
    <div className="monaco-editor">
      <textarea className="inputarea" aria-label="editor" />
    </div>
  )
}

describe('useShortcuts', () => {
  it('runs the handler and prevents the default when the editor textarea has focus', () => {
    const next = vi.fn()
    const view = render(<Harness handlers={{ 'next-file': next }} />)
    const textarea = view.getByLabelText('editor')
    const event = new KeyboardEvent('keydown', { key: 'j', bubbles: true, cancelable: true })
    textarea.dispatchEvent(event)

    expect(next).toHaveBeenCalledTimes(1)
    expect(event.defaultPrevented).toBe(true)
  })

  it('lets keys without a handler through', () => {
    const view = render(<Harness handlers={{ dismiss: undefined }} />)
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    view.getByLabelText('editor').dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
  })
})
