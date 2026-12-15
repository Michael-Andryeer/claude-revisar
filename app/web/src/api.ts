import { TOKEN_HEADER } from '../../shared/contracts.ts'
import type { CommentDraft, FileContents, InboxResponse, ReviewComment, TaskDetail } from '../../shared/contracts.ts'

export type TaskRef = { sessionId: string; taskId: number }

export type HashParams = { token: string | null; task: TaskRef | null }

const TOKEN_KEY = 'revisar:token'

const ERROR_MESSAGES: Record<string, string> = {
  unauthorized: 'Token inválido ou expirado: abra o app pelo /revisar no Claude Code',
  'session-ended': 'A sessão foi encerrada. Copie o texto dos comentários para levá-los a outra sessão.',
  'session-alive': 'A sessão ainda está ativa: só tarefas de sessões encerradas podem ser descartadas.',
  'no-comments': 'Não há comentários para enviar.',
  'task-not-found': 'Esta tarefa não está mais na caixa de entrada.',
  'file-not-found': 'Este arquivo não faz parte da revisão.',
  'comment-not-found': 'Este comentário já foi apagado ou enviado.',
  'invalid-text': 'O comentário precisa ter entre 1 e 4000 caracteres.',
  'too-many-comments': 'Limite de 500 comentários por tarefa atingido.',
  'body-too-large': 'O comentário é grande demais.',
}

export class ApiError extends Error {
  status: number
  code: string

  constructor(status: number, code: string) {
    super(ERROR_MESSAGES[code] ?? `Erro ${status} do servidor (${code})`)
    this.status = status
    this.code = code
  }
}

export const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Não deu para falar com o servidor de revisões.'

export const parseHash = (hash: string): HashParams => {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const token = params.get('token')
  const sessionId = params.get('session')
  const taskId = Number(params.get('task'))
  const hasTask = sessionId !== null && sessionId !== '' && Number.isInteger(taskId) && taskId > 0

  return { token: token === '' ? null : token, task: hasTask ? { sessionId, taskId } : null }
}

export const taskHash = (task: TaskRef | null) =>
  task === null ? '' : `#session=${encodeURIComponent(task.sessionId)}&task=${task.taskId}`

const storage = {
  get: () => {
    try {
      return sessionStorage.getItem(TOKEN_KEY)
    } catch {
      return null
    }
  },
  set: (token: string) => {
    try {
      sessionStorage.setItem(TOKEN_KEY, token)
    } catch {
      return
    }
  },
}

const memory: { token: string | null } = { token: null }

export const getToken = () => memory.token ?? storage.get()

export const readLocation = (): TaskRef | null => {
  const { token, task } = parseHash(window.location.hash)
  if (token !== null) {
    memory.token = token
    storage.set(token)
  }
  if (token !== null || task !== null) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${taskHash(task)}`)
  }

  return task
}

export const writeLocation = (task: TaskRef | null) => {
  const next = taskHash(task)
  if (window.location.hash !== next) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${next}`)
  }
}

const readError = async (response: Response) => {
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error
    }
  } catch {
    return `http-${response.status}`
  }

  return `http-${response.status}`
}

const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
  const headers: Record<string, string> = { [TOKEN_HEADER]: getToken() ?? '' }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
  }
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'omit',
  })
  if (!response.ok) {
    throw new ApiError(response.status, await readError(response))
  }
  const text = await response.text()

  return (text === '' ? undefined : JSON.parse(text)) as T
}

const taskPath = (ref: TaskRef, suffix = '') =>
  `/api/tasks/${encodeURIComponent(ref.sessionId)}/${ref.taskId}${suffix}`

export const api = {
  inbox: () => request<InboxResponse>('GET', '/api/inbox'),
  task: (ref: TaskRef) => request<TaskDetail>('GET', taskPath(ref)),
  file: (ref: TaskRef, path: string) =>
    request<FileContents>('GET', taskPath(ref, `/file?path=${encodeURIComponent(path)}`)),
  setReviewed: (ref: TaskRef, path: string, reviewed: boolean) =>
    request<unknown>('PUT', taskPath(ref, '/reviewed'), { path, reviewed }),
  addComment: (ref: TaskRef, draft: CommentDraft) => request<ReviewComment>('POST', taskPath(ref, '/comments'), draft),
  editComment: (ref: TaskRef, id: string, text: string) =>
    request<ReviewComment>('PATCH', taskPath(ref, `/comments/${encodeURIComponent(id)}`), { text }),
  deleteComment: (ref: TaskRef, id: string) =>
    request<unknown>('DELETE', taskPath(ref, `/comments/${encodeURIComponent(id)}`)),
  send: (ref: TaskRef) => request<{ messageId: string }>('POST', taskPath(ref, '/send')),
  discard: (ref: TaskRef) => request<unknown>('POST', taskPath(ref, '/discard')),
}
