import type { ReactNode } from 'react'

import { taskLabel } from '../../../shared/contracts.ts'
import type { InboxTask } from '../../../shared/contracts.ts'
import type { TaskRef } from '../api.ts'
import { formatClock, plural } from '../format.ts'
import { Kbd } from '../Kbd.tsx'
import { CountStrip } from '../ReviewStrip.tsx'
import { AllFiles } from './AllFiles.tsx'
import { folderName, groupInbox, isSameTask, tasksForFilter } from './grouping.ts'
import type { InboxFilter, TaskRow } from './grouping.ts'

export type InboxProps = {
  tasks: readonly InboxTask[]
  isLoading: boolean
  errorText: string | null
  filter: InboxFilter
  selected: TaskRef | null
  selectedPath: string | null
  onFilter: (filter: InboxFilter) => void
  onSelectTask: (ref: TaskRef) => void
  onSelectFile: (ref: TaskRef, path: string) => void
  onHelp: () => void
}

const BranchIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 16 16" className="h-3 w-3 shrink-0 fill-none stroke-current" strokeWidth="1.5">
    <circle cx="4.5" cy="3.5" r="1.75" />
    <circle cx="4.5" cy="12.5" r="1.75" />
    <circle cx="11.5" cy="5.5" r="1.75" />
    <path d="M4.5 5.25v5.5M11.5 7.25c0 2.5-2.5 3-6.2 3.9" />
  </svg>
)

const TaskRowButton = ({ row, isSelected, onSelect }: { row: TaskRow; isSelected: boolean; onSelect: () => void }) => {
  const { task, isMuted } = row

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={isSelected ? 'true' : undefined}
        className={[
          'relative flex w-full flex-col gap-1 rounded-md px-2.5 py-1.5 text-left',
          isSelected ? 'bg-accent-soft' : 'hover:bg-sunken',
          isMuted ? 'text-ink-3' : 'text-ink',
        ].join(' ')}
      >
        {isSelected && <span aria-hidden="true" className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-accent" />}
        <span className="flex w-full items-baseline gap-2">
          <span
            className={`min-w-0 truncate text-base ${isSelected ? 'font-semibold' : ''}`}
            title={task.title === undefined ? undefined : `${task.title}\n${taskLabel(task)}`}
          >
            {task.title ?? `tarefa ${task.taskId}`}
          </span>
          <span className="ml-auto shrink-0 font-mono text-2xs text-ink-3">{formatClock(task.closedAt)}</span>
        </span>
        <span className={`flex w-full items-center gap-2 ${isMuted ? 'opacity-60' : ''}`}>
          <CountStrip reviewed={task.reviewed} total={task.total} />
          <span className="font-mono text-2xs text-ink-2">
            {task.reviewed}/{task.total}
          </span>
          {task.comments > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-2xs text-note" title={plural(task.comments, 'comentário', 'comentários')}>
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-[1px] bg-note" />
              {task.comments}
            </span>
          )}
          {task.undelivered > 0 && <span className="chip chip-live">enviando…</span>}
        </span>
        {isMuted && <span className="text-2xs text-ink-3">sessão encerrada</span>}
      </button>
    </li>
  )
}

const TABS: { id: InboxFilter; label: string }[] = [
  { id: 'pending', label: 'Pendentes' },
  { id: 'all', label: 'Todas' },
  { id: 'concluded', label: 'Concluídas' },
]

const EmptyNote = ({ children }: { children: ReactNode }) => (
  <p className="px-4 py-6 text-sm leading-relaxed text-ink-3">{children}</p>
)

export const Inbox = (props: InboxProps) => {
  const { tasks, filter, selected } = props
  const pendingCount = tasksForFilter(tasks, 'pending').length
  const concludedCount = tasksForFilter(tasks, 'concluded').length
  const groups = filter === 'all' ? [] : groupInbox(tasks, filter)
  const counts: Record<InboxFilter, number | null> = { pending: pendingCount, all: null, concluded: concludedCount }

  return (
    <nav aria-label="Caixa de entrada" className="flex min-h-0 min-w-0 flex-col border-r border-rule bg-paper">
      <header className="flex items-center gap-2 px-4 pb-2 pt-4">
        <h1 className="font-display text-lg tracking-tight text-ink">Revisões</h1>
        {pendingCount > 0 && (
          <span className="rounded-full bg-accent px-1.5 font-mono text-2xs leading-[18px] text-accent-ink">{pendingCount}</span>
        )}
        <button type="button" className="btn btn-quiet ml-auto" onClick={props.onHelp} aria-label="Atalhos de teclado">
          <Kbd>?</Kbd>
        </button>
      </header>

      <div role="tablist" aria-label="Filtro" className="mx-3 mb-2 flex rounded-md bg-sunken p-0.5 ring-1 ring-inset ring-rule">
        {TABS.map(tab => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filter === tab.id}
            onClick={() => props.onFilter(tab.id)}
            className={`flex flex-1 items-center justify-center gap-1 rounded-[5px] px-1 py-1 text-xs ${filter === tab.id ? 'bg-panel text-ink shadow-sm ring-1 ring-rule' : 'text-ink-2 hover:text-ink'}`}
          >
            {tab.label}
            {counts[tab.id] !== null && counts[tab.id] !== 0 && (
              <span className="font-mono text-2xs text-ink-3">{counts[tab.id]}</span>
            )}
          </button>
        ))}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {props.errorText !== null && (
          <p role="alert" className="mx-3 mb-2 rounded-md bg-sunken px-3 py-2 text-xs text-danger">
            {props.errorText}
          </p>
        )}
        {props.isLoading && <EmptyNote>Carregando as revisões…</EmptyNote>}

        {filter === 'all' && !props.isLoading && (
          <AllFiles
            tasks={tasks}
            selected={selected}
            selectedPath={props.selectedPath}
            onSelectTask={props.onSelectTask}
            onSelectFile={props.onSelectFile}
          />
        )}

        {filter !== 'all' && !props.isLoading && groups.length === 0 && (
          <EmptyNote>
            {filter === 'pending'
              ? 'Nada pendente agora.'
              : 'Nenhuma tarefa concluída nas sessões ativas.'}
          </EmptyNote>
        )}

        {groups.map(project => (
          <section key={project.key} className="mt-2 px-2" aria-label={project.project}>
            <h2 className="truncate px-2 pb-1 pt-1.5 font-display text-sm text-ink">{project.project}</h2>
            {project.branches.map(branch => {
              const folder = folderName(branch.worktree)

              return (
                <div key={branch.key} className="mb-1.5">
                  <h3 className="px-2 py-0.5 font-mono text-xs text-ink-2">
                    <span className="flex items-center gap-1.5">
                      <BranchIcon />
                      <span className="truncate" title={branch.label}>
                        {branch.label}
                      </span>
                    </span>
                    {folder !== null && folder !== branch.label && folder !== project.project && (
                      <span className="block truncate pl-[18px] text-2xs text-ink-3" title={branch.worktree ?? ''}>
                        {folder}
                      </span>
                    )}
                  </h3>
                  <ul className="ml-[13px] border-l border-rule pl-1.5">
                    {branch.rows.map(row => (
                      <TaskRowButton
                        key={row.key}
                        row={row}
                        isSelected={isSameTask(row.task, selected)}
                        onSelect={() => props.onSelectTask(row.task)}
                      />
                    ))}
                  </ul>
                </div>
              )
            })}
          </section>
        ))}
      </div>
    </nav>
  )
}
