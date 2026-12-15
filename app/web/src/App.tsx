import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { InboxTask } from '../../shared/contracts.ts'
import { getToken, isUnauthorized, readLocation, writeLocation } from './api.ts'
import type { TaskRef } from './api.ts'
import { flattenGroups, groupInbox, isSameTask, neighborTask, taskKey, tasksForFilter } from './inbox/grouping.ts'
import type { InboxFilter } from './inbox/grouping.ts'
import { Inbox } from './inbox/Inbox.tsx'
import { useInbox } from './queries.ts'
import { ShortcutHint } from './ShortcutHint.tsx'
import { ShortcutsHelp } from './ShortcutsHelp.tsx'
import { TaskView } from './task/TaskView.tsx'
import { useShortcuts } from './useShortcuts.ts'

type Selection = TaskRef & { path: string | null }

const NO_TASKS: InboxTask[] = []

const OFFLINE =
  'Sem conexão com o servidor de revisões. Ele roda em segundo plano (claude-revisar start); tentando de novo a cada 2 s.'

export const UNAUTHORIZED = 'Token inválido ou expirado: abra o app pelo /revisar no Claude Code'

const Unauthorized = () => (
  <main className="grid h-full place-items-center bg-paper p-8">
    <div className="max-w-md">
      <p className="font-display text-lg text-ink">{UNAUTHORIZED}</p>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">
        O token fica só nesta janela e muda quando o servidor reinicia. Rode <code className="font-mono">/revisar</code>{' '}
        numa sessão do Claude Code para abrir a janela com um token novo.
      </p>
    </div>
  </main>
)

export const App = () => {
  const [initialTask] = useState(readLocation)
  const [token] = useState(getToken)
  const inbox = useInbox(token !== null)
  const tasks = inbox.data?.tasks ?? NO_TASKS
  const [filter, setFilter] = useState<InboxFilter>('pending')
  const [selection, setSelection] = useState<Selection | null>(
    initialTask === null ? null : { ...initialTask, path: null },
  )
  const [isHelpOpen, setHelpOpen] = useState(false)
  const lastPaths = useRef(new Map<string, string>())
  const discarded = useRef(new Set<string>())
  const seenNonce = useRef<string | null | undefined>(undefined)

  const pendingList = useMemo(
    () => flattenGroups(groupInbox(tasks, 'pending')).filter(task => !discarded.current.has(taskKey(task))),
    [tasks],
  )
  const navList = useMemo(
    () => (filter === 'concluded' ? flattenGroups(groupInbox(tasks, 'concluded')) : pendingList),
    [tasks, filter, pendingList],
  )

  const selectTask = useCallback((ref: TaskRef, path: string | null = null) => {
    setSelection({
      sessionId: ref.sessionId,
      taskId: ref.taskId,
      path: path ?? lastPaths.current.get(taskKey(ref)) ?? null,
    })
  }, [])

  const selectPath = useCallback((path: string) => {
    setSelection(current => (current === null || current.path === path ? current : { ...current, path }))
  }, [])

  useEffect(() => {
    if (selection !== null && selection.path !== null) {
      lastPaths.current.set(taskKey(selection), selection.path)
    }
  }, [selection])

  useEffect(() => {
    writeLocation(selection === null ? null : { sessionId: selection.sessionId, taskId: selection.taskId })
  }, [selection?.sessionId, selection?.taskId])

  useEffect(() => {
    if (selection !== null || inbox.data === undefined) {
      return
    }
    const first = pendingList[0]
    if (first !== undefined) {
      selectTask(first)
    }
  }, [selection, inbox.data, pendingList, selectTask])

  useEffect(() => {
    const data = inbox.data
    if (data === undefined) {
      return
    }
    const nonce = data.navigate?.nonce ?? null
    if (seenNonce.current === undefined) {
      seenNonce.current = nonce
      return
    }
    if (data.navigate !== undefined && nonce !== seenNonce.current) {
      seenNonce.current = nonce
      selectTask(data.navigate)
    }
  }, [inbox.data, selectTask])

  const onDiscarded = useCallback(() => {
    if (selection === null) {
      return
    }
    discarded.current.add(taskKey(selection))
    const next = pendingList.find(task => !isSameTask(task, selection)) ?? null
    setSelection(next === null ? null : { sessionId: next.sessionId, taskId: next.taskId, path: null })
  }, [selection, pendingList])

  const moveTask = (step: 1 | -1) => {
    const next = neighborTask(navList, selection, step)
    if (next !== null && !isSameTask(next, selection)) {
      selectTask(next)
    }
  }

  useShortcuts({
    'next-task': () => moveTask(1),
    'prev-task': () => moveTask(-1),
    help: () => setHelpOpen(open => !open),
    dismiss: isHelpOpen ? () => setHelpOpen(false) : undefined,
  })

  if (token === null || isUnauthorized(inbox.error)) {
    return <Unauthorized />
  }

  const hasPending = tasksForFilter(tasks, 'pending').length > 0

  return (
    <div className="app-grid h-full bg-paper text-ink">
      <Inbox
        tasks={tasks}
        isLoading={inbox.isPending}
        errorText={inbox.isError ? OFFLINE : null}
        filter={filter}
        selected={selection}
        selectedPath={selection?.path ?? null}
        onFilter={setFilter}
        onSelectTask={selectTask}
        onSelectFile={selectTask}
        onHelp={() => setHelpOpen(true)}
      />
      {selection === null ? (
        <main className="col-span-2 min-h-0 bg-panel">
          {inbox.isPending ? null : hasPending ? (
            <ShortcutHint title="Escolha uma tarefa na caixa de entrada." />
          ) : (
            <div className="grid h-full place-items-center p-8">
              <p className="max-w-sm text-center font-display text-lg leading-relaxed text-ink-2">
                Nenhuma revisão pendente. Quando o Claude terminar uma tarefa, ela aparece aqui.
              </p>
            </div>
          )}
        </main>
      ) : (
        <TaskView
          key={taskKey(selection)}
          taskRef={{ sessionId: selection.sessionId, taskId: selection.taskId }}
          path={selection.path}
          inboxTasks={tasks}
          onSelectPath={selectPath}
          onDiscarded={onDiscarded}
        />
      )}
      {isHelpOpen && <ShortcutsHelp onClose={() => setHelpOpen(false)} />}
    </div>
  )
}
