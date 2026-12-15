import type { InboxTask, ReviewComment, TaskDetail, TaskFile } from '../../../shared/contracts.ts'

export const inboxTask = (overrides: Partial<InboxTask> = {}): InboxTask => ({
  sessionId: 's1',
  taskId: 1,
  project: 'api',
  branch: 'main',
  worktree: null,
  closedAt: Date.UTC(2026, 11, 15, 14, 2),
  artifactUrl: 'https://claude.ai/artifact/abc',
  isAlive: true,
  status: 'pending',
  reviewed: 0,
  total: 2,
  comments: 0,
  undelivered: 0,
  ...overrides,
})

export const taskFile = (overrides: Partial<TaskFile> = {}): TaskFile => ({
  path: '/repo/src/a.ts',
  displayPath: 'src/a.ts',
  repoKey: '/repo/.git',
  repoPath: 'src/a.ts',
  origin: 'tool',
  order: 0,
  isUnchanged: false,
  isReviewed: false,
  overlaps: [],
  ...overrides,
})

export const comment = (overrides: Partial<ReviewComment> = {}): ReviewComment => ({
  id: 'c1',
  path: '/repo/src/a.ts',
  line: 3,
  side: 'final',
  text: 'e se vier vazio?',
  createdAt: 1,
  ...overrides,
})

export const taskDetail = (
  overrides: Partial<Omit<TaskDetail, 'files' | 'comments'>> & { files?: TaskFile[]; comments?: ReviewComment[] } = {},
): TaskDetail => {
  const { comments: list, ...rest } = overrides
  const task = inboxTask(rest)
  const files = overrides.files ?? [
    taskFile(),
    taskFile({ path: '/repo/src/b.ts', displayPath: 'src/b.ts', repoPath: 'src/b.ts', order: 1 }),
  ]

  return { ...task, files, comments: list ?? [] }
}
