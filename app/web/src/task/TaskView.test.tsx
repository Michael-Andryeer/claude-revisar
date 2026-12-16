// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TaskDetail } from '../../../shared/contracts.ts'
import { api } from '../api.ts'
import { comment, taskDetail, taskFile } from '../test/fixtures.ts'
import { TaskView } from './TaskView.tsx'

vi.mock('./DiffView.tsx', async () => {
  const { createElement, forwardRef } = await import('react')

  return { DiffView: forwardRef(() => createElement('div', { 'data-testid': 'diff' })) }
})

const ref = { sessionId: 's1', taskId: 1 }

const renderTask = (detail: TaskDetail, path: string | null = '/repo/src/a.ts') => {
  vi.spyOn(api, 'task').mockResolvedValue(detail)
  vi.spyOn(api, 'file').mockResolvedValue({ original: 'a\n', final: 'b\n', language: 'typescript' })
  const setReviewed = vi.spyOn(api, 'setReviewed').mockResolvedValue({ ok: true })
  const send = vi.spyOn(api, 'send').mockResolvedValue({ messageId: 'm1' })
  const discard = vi.spyOn(api, 'discard').mockResolvedValue({ ok: true })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const onSelectPath = vi.fn()
  const onDiscarded = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <TaskView taskRef={ref} path={path} inboxTasks={[]} onSelectPath={onSelectPath} onDiscarded={onDiscarded} />
    </QueryClientProvider>,
  )

  return { setReviewed, send, discard, onSelectPath, onDiscarded }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('TaskView', () => {
  it('shows the task header with the artifact link', async () => {
    renderTask(taskDetail())

    expect(await screen.findByRole('heading', { name: 'api · main · tarefa 1' })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Abrir resumo/ }).getAttribute('href')).toBe('https://claude.ai/artifact/abc')
    expect(screen.queryByRole('link', { name: /Abrir PR/ })).toBeNull()
  })

  it('shows the task title with its label and the link to the PR', async () => {
    renderTask(
      taskDetail({
        project: 'vyora',
        branch: 'feat/vyr-82-agenda',
        worktree: '/v/.worktrees/vyr-82',
        title: 'VYR-82 · Agenda da oferta (PR #58)',
        link: 'https://github.com/o/r/pull/58',
      }),
    )

    expect(await screen.findByRole('heading', { name: 'VYR-82 · Agenda da oferta (PR #58)' })).toBeTruthy()
    expect(screen.getByText('vyora · feat/vyr-82-agenda · tarefa 1')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Abrir PR/ }).getAttribute('href')).toBe('https://github.com/o/r/pull/58')
  })

  it('marks a file as reviewed through the API', async () => {
    const { setReviewed } = renderTask(taskDetail())

    fireEvent.click(await screen.findByRole('checkbox', { name: 'Revisado: src/b.ts' }))

    await waitFor(() => expect(setReviewed).toHaveBeenCalledWith(ref, '/repo/src/b.ts', true))
  })

  it('marks the current file with r and moves to the next unreviewed one', async () => {
    const { setReviewed, onSelectPath } = renderTask(taskDetail())
    await screen.findByRole('heading', { name: 'api · main · tarefa 1' })

    fireEvent.keyDown(document.body, { key: 'r' })

    await waitFor(() => expect(setReviewed).toHaveBeenCalledWith(ref, '/repo/src/a.ts', true))
    expect(onSelectPath).toHaveBeenCalledWith('/repo/src/b.ts')
  })

  it('sends the comments in one batch with "Enviar comentários (N)"', async () => {
    const { send } = renderTask(
      taskDetail({ comments: [comment(), comment({ id: 'c2', path: '/repo/src/b.ts', line: undefined, side: undefined })] }),
    )

    fireEvent.click(await screen.findByRole('button', { name: /Enviar comentários \(2\)/ }))

    await waitFor(() => expect(send).toHaveBeenCalledWith(ref))
  })

  it('hides the send button when there are no comments', async () => {
    renderTask(taskDetail())
    await screen.findByRole('heading', { name: 'api · main · tarefa 1' })

    expect(screen.queryByRole('button', { name: /Enviar comentários/ })).toBeNull()
    expect(screen.getByText('Nenhum comentário para enviar.')).toBeTruthy()
  })

  it('offers "Copiar texto" and "Descartar tarefa" instead of sending when the session ended', async () => {
    const { discard, onDiscarded } = renderTask(taskDetail({ isAlive: false, comments: [comment()] }))

    expect(await screen.findByRole('button', { name: 'Copiar texto' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Enviar comentários/ })).toBeNull()
    expect(screen.getByText('sessão encerrada')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Descartar tarefa' }))
    expect(discard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar descarte' }))

    await waitFor(() => expect(discard).toHaveBeenCalledWith(ref))
    await waitFor(() => expect(onDiscarded).toHaveBeenCalled())
  })

  it('keeps an ended session read-only', async () => {
    renderTask(taskDetail({ isAlive: false }))

    const checkbox = await screen.findByRole('checkbox', { name: 'Revisado: src/a.ts' })
    expect((checkbox as HTMLInputElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: /Comentar arquivo/ })).toBeNull()
    expect(screen.getByText(/A sessão que fez esta tarefa foi encerrada/)).toBeTruthy()
  })

  it('lists important files first with their note, tags and overlaps', async () => {
    renderTask(
      taskDetail({
        files: [
          taskFile({ path: '/repo/x.ts', displayPath: 'x.ts', order: 0, isUnchanged: true }),
          taskFile({
            path: '/repo/y.ts',
            displayPath: 'y.ts',
            order: 1,
            important: true,
            note: 'regra do limite',
            noteOrder: 0,
            origin: 'new',
            overlaps: [{ sessionId: 's9', taskId: 4 }],
          }),
        ],
      }),
      '/repo/y.ts',
    )

    const list = await screen.findByRole('list', { name: 'Arquivos da tarefa' })
    const rows = Array.from(list.querySelectorAll('li')).map(row => row.textContent ?? '')

    expect(rows[0]).toContain('y.ts')
    expect(rows[0]).toContain('regra do limite')
    expect(rows[0]).toContain('novo')
    expect(rows[0]).toContain('também alterado em: tarefa 4')
    expect(rows[1]).toContain('sem diferença final')
  })

  it('opens the composer for the file with Shift+C and saves with Ctrl+Enter', async () => {
    const add = vi.spyOn(api, 'addComment').mockResolvedValue(comment({ id: 'n1', line: undefined, side: undefined }))
    renderTask(taskDetail())
    await screen.findByRole('heading', { name: 'api · main · tarefa 1' })

    fireEvent.keyDown(document.body, { key: 'C', shiftKey: true })
    const composer = await screen.findByRole('textbox', { name: 'Comentário: arquivo' })
    fireEvent.change(composer, { target: { value: 'faltou teste' } })
    fireEvent.keyDown(composer, { key: 'Enter', ctrlKey: true })

    await waitFor(() => expect(add).toHaveBeenCalledWith(ref, { path: '/repo/src/a.ts', text: 'faltou teste' }))
  })
})
