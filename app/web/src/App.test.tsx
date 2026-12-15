// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { InboxResponse } from '../../shared/contracts.ts'
import { ApiError, api } from './api.ts'
import type { TaskRef } from './api.ts'
import { App, UNAUTHORIZED } from './App.tsx'
import { queryKeys } from './queries.ts'
import { inboxTask, taskDetail } from './test/fixtures.ts'

vi.mock('./task/DiffView.tsx', async () => {
  const { createElement, forwardRef } = await import('react')

  return { DiffView: forwardRef(() => createElement('div', { 'data-testid': 'diff' })) }
})

const taskA = inboxTask({ sessionId: 'a', taskId: 1, project: 'api', branch: 'main' })
const taskB = inboxTask({ sessionId: 'b', taskId: 2, project: 'web', branch: 'feat-limite' })

const setup = (inbox: InboxResponse | Error) => {
  if (inbox instanceof Error) {
    vi.spyOn(api, 'inbox').mockRejectedValue(inbox)
  } else {
    vi.spyOn(api, 'inbox').mockResolvedValue(inbox)
  }
  vi.spyOn(api, 'task').mockImplementation(async (ref: TaskRef) => {
    const { sessionId, taskId, project, branch } = ref.sessionId === 'a' ? taskA : taskB

    return taskDetail({ sessionId, taskId, project, branch })
  })
  vi.spyOn(api, 'file').mockResolvedValue({ original: '', final: '', language: 'plaintext' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  )

  return client
}

beforeEach(() => {
  window.history.replaceState(null, '', '/#token=segredo')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('App', () => {
  it('keeps the token out of the visible URL', async () => {
    setup({ tasks: [taskA] })

    await screen.findByRole('heading', { name: 'api · main · tarefa 1' })
    expect(window.location.hash).toBe('#session=a&task=1')
    expect(sessionStorage.getItem('revisar:token')).toBe('segredo')
  })

  it('selects the task from the URL fragment', async () => {
    window.history.replaceState(null, '', '/#token=segredo&session=b&task=2')
    setup({ tasks: [taskA, taskB] })

    expect(await screen.findByRole('heading', { name: 'web · feat-limite · tarefa 2' })).toBeTruthy()
  })

  it('selects the task of a new navigate nonce and ignores the one already seen', async () => {
    const client = setup({ tasks: [taskA, taskB], navigate: { sessionId: 'b', taskId: 2, nonce: 'n1' } })

    expect(await screen.findByRole('heading', { name: 'api · main · tarefa 1' })).toBeTruthy()

    act(() => {
      client.setQueryData(queryKeys.inbox, {
        tasks: [taskA, taskB],
        navigate: { sessionId: 'b', taskId: 2, nonce: 'n2' },
      })
    })

    expect(await screen.findByRole('heading', { name: 'web · feat-limite · tarefa 2' })).toBeTruthy()
    await waitFor(() => expect(window.location.hash).toBe('#session=b&task=2'))
  })

  it('shows the empty state when nothing is pending', async () => {
    setup({ tasks: [] })

    expect(
      await screen.findByText('Nenhuma revisão pendente. Quando o Claude terminar uma tarefa, ela aparece aqui.'),
    ).toBeTruthy()
  })

  it('explains how to reopen the app when the token is rejected', async () => {
    setup(new ApiError(401, 'unauthorized'))

    expect(await screen.findByText(UNAUTHORIZED)).toBeTruthy()
  })
})
