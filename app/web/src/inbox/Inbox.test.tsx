// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { InboxTask } from '../../../shared/contracts.ts'
import { inboxTask } from '../test/fixtures.ts'
import { Inbox } from './Inbox.tsx'

const renderInbox = (tasks: InboxTask[]) => {
  const onSelectTask = vi.fn()
  render(
    <Inbox
      tasks={tasks}
      isLoading={false}
      errorText={null}
      filter="pending"
      selected={null}
      selectedPath={null}
      onFilter={vi.fn()}
      onSelectTask={onSelectTask}
      onSelectFile={vi.fn()}
      onHelp={vi.fn()}
    />,
  )

  return { onSelectTask }
}

afterEach(() => {
  cleanup()
})

describe('Inbox', () => {
  it('shows the task title under its branch, and the task number when there is no title', () => {
    const titled = inboxTask({
      sessionId: 'a',
      taskId: 3,
      project: 'vyora',
      branch: 'feat/vyr-82-agenda',
      worktree: '/v/.worktrees/vyr-82',
      title: 'VYR-82 · Agenda da oferta (PR #58)',
      link: 'https://github.com/o/r/pull/58',
    })
    const { onSelectTask } = renderInbox([titled, inboxTask({ sessionId: 'b', taskId: 1, project: 'vyora', branch: 'main' })])

    const title = screen.getByText('VYR-82 · Agenda da oferta (PR #58)')
    expect(title.getAttribute('title')).toBe('VYR-82 · Agenda da oferta (PR #58)\nvyora · feat/vyr-82-agenda · tarefa 3')
    expect(title.closest('ul')?.parentElement?.querySelector('h3')?.textContent).toContain('feat/vyr-82-agenda')
    expect(screen.getByRole('button', { name: /tarefa 1/ })).toBeTruthy()
    expect(screen.queryByText('tarefa 3')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /VYR-82 · Agenda da oferta/ }))
    expect(onSelectTask).toHaveBeenCalledWith(titled)
  })
})
