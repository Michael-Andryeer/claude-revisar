import { taskLabel } from '../../../shared/contracts.ts'
import type { InboxTask, TaskFile } from '../../../shared/contracts.ts'

export const overlapText = (overlaps: TaskFile['overlaps'], tasks: readonly InboxTask[]) =>
  `também alterado em: ${overlaps
    .map(other => {
      const found = tasks.find(task => task.sessionId === other.sessionId && task.taskId === other.taskId)

      return found === undefined ? `tarefa ${other.taskId}` : taskLabel(found)
    })
    .join(', ')}`
