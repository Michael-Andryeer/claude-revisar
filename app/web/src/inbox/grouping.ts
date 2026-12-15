import type { InboxTask } from '../../../shared/contracts.ts'
import type { TaskRef } from '../api.ts'

export type InboxFilter = 'pending' | 'all' | 'concluded'

export type TaskRow = { key: string; task: InboxTask; isMuted: boolean }

export type BranchGroup = { key: string; label: string; worktree: string | null; rows: TaskRow[] }

export type ProjectGroup = { key: string; project: string; branches: BranchGroup[] }

export const taskKey = (ref: TaskRef) => `${ref.sessionId}/${ref.taskId}`

export const isSameTask = (a: TaskRef | null, b: TaskRef | null) =>
  a !== null && b !== null && a.sessionId === b.sessionId && a.taskId === b.taskId

export const folderName = (path: string | null) => {
  if (path === null) {
    return null
  }
  const name = path.replace(/\/+$/, '').split('/').pop() ?? ''

  return name === '' ? null : name
}

export const branchLabel = (task: Pick<InboxTask, 'branch' | 'worktree'>) =>
  task.branch ?? folderName(task.worktree) ?? 'sem branch'

export const tasksForFilter = (tasks: readonly InboxTask[], filter: InboxFilter) =>
  filter === 'concluded'
    ? tasks.filter(task => task.status === 'concluded' && task.isAlive)
    : tasks.filter(task => task.status === 'pending')

export const groupInbox = (tasks: readonly InboxTask[], filter: InboxFilter): ProjectGroup[] => {
  const projects = new Map<string, ProjectGroup>()
  for (const task of tasksForFilter(tasks, filter)) {
    const project = projects.get(task.project) ?? { key: task.project, project: task.project, branches: [] }
    projects.set(task.project, project)
    const branchKey = `${task.project}\u0000${task.worktree ?? ''}\u0000${task.branch ?? ''}`
    const existing = project.branches.find(branch => branch.key === branchKey)
    const branch = existing ?? { key: branchKey, label: branchLabel(task), worktree: task.worktree, rows: [] }
    if (existing === undefined) {
      project.branches.push(branch)
    }
    branch.rows.push({ key: taskKey(task), task, isMuted: !task.isAlive })
  }

  return [...projects.values()]
}

export const flattenGroups = (groups: readonly ProjectGroup[]): InboxTask[] =>
  groups.flatMap(project => project.branches.flatMap(branch => branch.rows.map(row => row.task)))

export const neighborTask = (list: readonly InboxTask[], current: TaskRef | null, step: 1 | -1): InboxTask | null => {
  if (list.length === 0) {
    return null
  }
  const index = list.findIndex(task => isSameTask(task, current))
  if (index === -1) {
    return list[0] ?? null
  }

  return list[Math.min(list.length - 1, Math.max(0, index + step))] ?? null
}
