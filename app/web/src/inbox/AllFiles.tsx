import { useQueries } from '@tanstack/react-query'

import { orderedFiles, taskLabel, taskName } from '../../../shared/contracts.ts'
import type { InboxTask, TaskDetail } from '../../../shared/contracts.ts'
import { api } from '../api.ts'
import type { TaskRef } from '../api.ts'
import { formatClock, plural, splitPath } from '../format.ts'
import { queryKeys } from '../queries.ts'
import { overlapText } from '../task/overlap.ts'
import { isSameTask, tasksForFilter } from './grouping.ts'

export type AllFilesProps = {
  tasks: readonly InboxTask[]
  selected: TaskRef | null
  selectedPath: string | null
  onSelectTask: (ref: TaskRef) => void
  onSelectFile: (ref: TaskRef, path: string) => void
}

export const summarize = (details: readonly TaskDetail[]) => {
  const files = details.flatMap(detail => detail.files.filter(file => !file.isUnchanged))

  return { files: files.length, overlapping: files.filter(file => file.overlaps.length > 0).length }
}

export const AllFiles = ({ tasks, selected, selectedPath, onSelectTask, onSelectFile }: AllFilesProps) => {
  const pending = tasksForFilter(tasks, 'pending')
  const results = useQueries({
    queries: pending.map(task => ({
      queryKey: queryKeys.task(task),
      queryFn: () => api.task(task),
      refetchInterval: 5000,
    })),
  })
  const loaded = results.flatMap(result => (result.data === undefined ? [] : [result.data]))
  const { files, overlapping } = summarize(loaded)

  if (pending.length === 0) {
    return (
      <p className="px-4 py-6 text-sm leading-relaxed text-ink-3">Nada pendente agora.</p>
    )
  }

  return (
    <div className="px-2">
      <p className="px-2 pb-2 text-xs text-ink-2">
        {plural(files, 'arquivo', 'arquivos')} em {plural(pending.length, 'tarefa', 'tarefas')}
        {overlapping > 0 && <span className="text-danger"> · {overlapping} em mais de uma</span>}
      </p>
      {pending.map((task, index) => {
        const detail = results[index]?.data
        const isCurrentTask = isSameTask(task, selected)

        return (
          <section key={`${task.sessionId}/${task.taskId}`} className="mb-3" aria-label={taskName(task)}>
            <button
              type="button"
              onClick={() => onSelectTask(task)}
              className={`flex w-full items-baseline gap-2 rounded-md px-2 py-1 text-left font-mono text-xs ${isCurrentTask ? 'text-ink' : 'text-ink-2 hover:bg-sunken'} ${task.isAlive ? '' : 'opacity-60'}`}
            >
              <span className="min-w-0 truncate" title={taskLabel(task)}>
                {taskName(task)}
              </span>
              <span className="ml-auto shrink-0 text-2xs text-ink-3">{formatClock(task.closedAt)}</span>
            </button>
            {detail === undefined ? (
              <p className="px-2 py-1 text-xs text-ink-3">Carregando…</p>
            ) : (
              <ul>
                {orderedFiles(detail.files).map(file => {
                  const { dir, name } = splitPath(file.displayPath)
                  const isCurrent = isCurrentTask && selectedPath === file.path

                  return (
                    <li key={file.path}>
                      <button
                        type="button"
                        onClick={() => onSelectFile(task, file.path)}
                        aria-current={isCurrent ? 'true' : undefined}
                        className={`relative block w-full rounded-md px-2 py-1 text-left ${isCurrent ? 'bg-accent-soft' : 'hover:bg-sunken'}`}
                      >
                        {isCurrent && (
                          <span aria-hidden="true" className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-accent" />
                        )}
                        <span className="flex items-baseline gap-1.5">
                          {file.overlaps.length > 0 && (
                            <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 self-center rounded-full bg-danger" />
                          )}
                          <span
                            className={`min-w-0 truncate font-mono text-sm ${file.isUnchanged ? 'text-ink-3' : 'text-ink'} ${file.isReviewed ? 'opacity-60' : ''}`}
                          >
                            {name}
                          </span>
                          {file.isReviewed && <span className="ml-auto shrink-0 text-2xs text-ink-3">revisado</span>}
                        </span>
                        {dir !== '' && <span className="block truncate font-mono text-2xs text-ink-3">{dir}</span>}
                        {file.overlaps.length > 0 && (
                          <span className="block text-xs text-danger">{overlapText(file.overlaps, tasks)}</span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
