export type BaselineOrigin = 'tool' | 'bash-hunks' | 'git-head' | 'missing' | 'new'

export type FileEntry = {
  path: string
  origin: BaselineOrigin
  snapshot?: string
  isDeleted?: boolean
  important?: boolean
  note?: string
  noteOrder?: number
  order: number
}

export type TaskName = { title: string; link?: string }

export type Round = { id: number; files: Record<string, FileEntry>; names?: Record<string, TaskName> }

export type AnotarInput = {
  files?: { path: string; note: string }[]
  tasks?: { path: string; title: string; link?: string }[]
}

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

export type ReviewComment = {
  id: string
  path: string
  line?: number
  side?: 'original' | 'final'
  text: string
  createdAt: number
}

export type ReviewState = { reviewed: Record<string, true>; comments: ReviewComment[]; discarded?: true }

export type OutboxMessage = { id: string; taskId: number; text: string; createdAt: number }

declare module 'claude-code' {
  interface PluginState {
    revisar: { open: Round; closed: number[]; last: number[]; delivered: string[] }
  }

  interface McpToolInputs {
    mcp__revisar__anotar: AnotarInput
  }
}
