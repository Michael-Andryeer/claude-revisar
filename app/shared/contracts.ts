export type BaselineOrigin = 'tool' | 'bash-hunks' | 'git-head' | 'missing' | 'new'

export type ServerInfo = { port: number; token: string; pid: number; startedAt: number }

export type SessionInfo = {
  sessionId: string
  cwd: string
  project: string
  branch: string | null
  worktree: string | null
  startedAt: number
  heartbeatAt: number
  endedAt?: number
}

export type ReviewFileEntry = {
  path: string
  displayPath: string
  repoKey: string | null
  repoPath: string | null
  origin: BaselineOrigin
  snapshot?: string
  isDeleted?: boolean
  important?: boolean
  note?: string
  noteOrder?: number
  order: number
}

export type ReviewGroup = {
  root: string | null
  project: string | null
  branch: string | null
  worktree: string | null
  title?: string
  link?: string
}

export type ReviewFile = {
  taskId: number
  sessionId: string
  closedAt: number
  artifactUrl: string
  group?: ReviewGroup
  files: ReviewFileEntry[]
}

export type CommentSide = 'original' | 'final'

export type ReviewComment = {
  id: string
  path: string
  line?: number
  side?: CommentSide
  text: string
  createdAt: number
}

export type ReviewState = { reviewed: Record<string, true>; comments: ReviewComment[]; discarded?: true }

export type OutboxMessage = { id: string; taskId: number; text: string; createdAt: number }

export type TaskStatus = 'pending' | 'concluded'

export type InboxTask = {
  sessionId: string
  taskId: number
  project: string
  branch: string | null
  worktree: string | null
  title?: string
  link?: string
  closedAt: number
  artifactUrl: string
  isAlive: boolean
  status: TaskStatus
  reviewed: number
  total: number
  comments: number
  undelivered: number
}

export type TaskFile = ReviewFileEntry & {
  isUnchanged: boolean
  isReviewed: boolean
  overlaps: { sessionId: string; taskId: number }[]
}

export type TaskDetail = Omit<InboxTask, 'comments'> & { files: TaskFile[]; comments: ReviewComment[] }

export type Navigate = { sessionId: string; taskId: number; nonce: string }

export type InboxResponse = { tasks: InboxTask[]; navigate?: Navigate }

export type FileContents =
  | { original: string; final: string; language: string }
  | { error: 'too-large' | 'unreadable' }

export type CommentDraft = { path: string; line?: number; side?: CommentSide; text: string }

export const TOKEN_HEADER = 'x-revisar-token'
export const HEARTBEAT_MS = 30_000
export const ALIVE_WINDOW_MS = 90_000
export const MAX_FILE_BYTES = 4 * 1024 * 1024

export const orderedFiles = <T extends ReviewFileEntry>(files: readonly T[]): T[] => {
  const important = files.filter(file => file.important === true).sort((a, b) => (a.noteOrder ?? 0) - (b.noteOrder ?? 0))
  const rest = files.filter(file => file.important !== true).sort((a, b) => a.order - b.order)

  return [...important, ...rest]
}

export const countReview = (files: readonly { path: string; isUnchanged: boolean }[], reviewed: ReviewState['reviewed']) => {
  const counted = files.filter(file => !file.isUnchanged)

  return { total: counted.length, reviewed: counted.filter(file => reviewed[file.path] === true).length }
}

export const isConcluded = (files: readonly { path: string; isUnchanged: boolean }[], reviewed: ReviewState['reviewed']) => {
  const { total, reviewed: done } = countReview(files, reviewed)

  return done === total
}

export const overlapKey = (file: Pick<ReviewFileEntry, 'path' | 'repoKey' | 'repoPath'>): string =>
  file.repoKey !== null && file.repoPath !== null ? `${file.repoKey}::${file.repoPath}` : file.path

export const isSessionAlive = (session: Pick<SessionInfo, 'heartbeatAt' | 'endedAt'>, now: number) =>
  session.endedAt === undefined && now - session.heartbeatAt <= ALIVE_WINDOW_MS

export type TaskIdentity = Pick<InboxTask, 'project' | 'branch' | 'worktree' | 'title' | 'link'>

export const taskIdentity = (
  session: Pick<SessionInfo, 'project' | 'branch' | 'worktree'>,
  group: ReviewGroup | undefined,
): TaskIdentity => ({
  project: group?.project ?? session.project,
  branch: group === undefined ? session.branch : group.branch,
  worktree: group === undefined ? session.worktree : group.worktree,
  ...(group?.title === undefined ? {} : { title: group.title }),
  ...(group?.link === undefined ? {} : { link: group.link }),
})

export const taskLabel = (task: { project: string; branch: string | null; taskId: number }) =>
  [task.project, task.branch, `tarefa ${task.taskId}`].filter(Boolean).join(' · ')

export const taskName = (task: { project: string; branch: string | null; taskId: number; title?: string }) =>
  task.title ?? taskLabel(task)

const indent = (text: string) => text.trim().replace(/\n/g, '\n  ')

export const formatCommentsMessage = (
  task: {
    project: string
    branch: string | null
    worktree?: string | null
    title?: string
    link?: string
    taskId: number
    files: readonly ReviewFileEntry[]
  },
  comments: readonly ReviewComment[],
): string => {
  const position = new Map(orderedFiles(task.files).map((file, index) => [file.path, index]))
  const shown = new Map(task.files.map(file => [file.path, file.displayPath]))
  const sorted = [...comments].sort(
    (a, b) =>
      (position.get(a.path) ?? Number.MAX_SAFE_INTEGER) - (position.get(b.path) ?? Number.MAX_SAFE_INTEGER) ||
      (a.line ?? 0) - (b.line ?? 0) ||
      a.createdAt - b.createdAt,
  )
  const lines = sorted.map(comment => {
    const where = shown.get(comment.path) ?? comment.path
    const line =
      comment.line === undefined ? '' : ` linha ${comment.line}${comment.side === 'original' ? ' do original' : ''}`

    return `- \`${where}\`${line}: ${indent(comment.text)}`
  })

  const header = [
    `Comentários da revisão (${taskLabel(task)}):`,
    ...(task.title === undefined ? [] : [`Título: ${task.title}`]),
    ...(task.link === undefined ? [] : [`PR: ${task.link}`]),
    ...(task.worktree === undefined || task.worktree === null ? [] : [`Worktree: ${task.worktree}`]),
  ]

  return [...header, ...lines].join('\n')
}
