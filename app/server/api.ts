import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { TOKEN_HEADER, formatCommentsMessage, isSessionAlive, taskIdentity } from '../shared/contracts.ts'
import type { CommentSide, InboxResponse, InboxTask, Navigate, OutboxMessage, ReviewComment, ReviewState } from '../shared/contracts.ts'
import {
  HttpError,
  isHostAllowed,
  isOriginAllowed,
  isTokenValid,
  readJsonBody,
  sendError,
  sendJson,
  serveStatic,
} from './security.ts'
import { SESSION_ID_RE } from './store.ts'
import type { Store, TaskRef } from './store.ts'

export const MAX_COMMENT_CHARS = 4000
export const MAX_COMMENTS_PER_TASK = 500

const TASK_ID_RE = /^[1-9]\d{0,9}$/
const COMMENT_ID_RE = /^[A-Za-z0-9-]{1,64}$/



export type ApiOptions = {
  store: Store
  token: string
  port: () => number
  distDir: string
  navigation: { current?: Navigate }
  requestOpen: (sessionId?: string, taskId?: number) => Promise<unknown>
}

type Task = NonNullable<Awaited<ReturnType<Store['findTask']>>>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asBody = (value: unknown) => {
  if (!isRecord(value)) {
    throw new HttpError(400, 'invalid-body')
  }

  return value
}

const isPresent = (value: unknown) => value !== undefined && value !== null

const allow = (req: IncomingMessage, method: string) => {
  if (req.method !== method) {
    throw new HttpError(405, 'method-not-allowed')
  }
}

const parseTaskRef = (session: string | undefined, task: string | undefined): TaskRef => {
  if (session === undefined || !SESSION_ID_RE.test(session)) {
    throw new HttpError(400, 'invalid-session')
  }
  if (task === undefined || !TASK_ID_RE.test(task)) {
    throw new HttpError(400, 'invalid-task')
  }

  return { sessionId: session, taskId: Number(task) }
}

export const parseText = (value: unknown) => {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '' || text.length > MAX_COMMENT_CHARS) {
    throw new HttpError(400, 'invalid-text')
  }

  return text
}

export const parseDraft = (value: unknown) => {
  const body = asBody(value)
  if (typeof body.path !== 'string' || body.path === '') {
    throw new HttpError(400, 'invalid-path')
  }
  const text = parseText(body.text)
  const line = isPresent(body.line) ? body.line : undefined
  if (line !== undefined && !(Number.isInteger(line) && (line as number) > 0)) {
    throw new HttpError(400, 'invalid-line')
  }
  const side = isPresent(body.side) ? body.side : undefined
  if (side !== undefined && side !== 'original' && side !== 'final') {
    throw new HttpError(400, 'invalid-side')
  }

  return {
    path: body.path,
    text,
    ...(line === undefined ? {} : { line: line as number, side: (side ?? 'final') as CommentSide }),
  }
}

const parseOpenRequest = (value: unknown) => {
  const body = asBody(value)
  const session = isPresent(body.session) ? body.session : undefined
  if (session !== undefined && (typeof session !== 'string' || !SESSION_ID_RE.test(session))) {
    throw new HttpError(400, 'invalid-session')
  }
  const task = isPresent(body.task) ? String(body.task) : undefined
  if (task !== undefined && !TASK_ID_RE.test(task)) {
    throw new HttpError(400, 'invalid-task')
  }

  return { sessionId: session, taskId: task === undefined ? undefined : Number(task) }
}

const requireFile = (task: Task, path: string) => {
  if (!task.review.files.some(file => file.path === path)) {
    throw new HttpError(404, 'file-not-found')
  }
}

export const createApi = (options: ApiOptions) => {
  const { store } = options

  const requireTask = async (ref: TaskRef) => {
    const task = await store.findTask(ref)
    if (task === null) {
      throw new HttpError(404, 'task-not-found')
    }

    return task
  }

  const changeState = async <T>(ref: TaskRef, change: (state: ReviewState) => { state: ReviewState; result: T }) =>
    store.withTaskLock(ref, async () => {
      const { state, result } = change(await store.readState(ref))
      await store.writeState(ref, state)

      return result
    })

  const setReviewed = async (req: IncomingMessage, ref: TaskRef) => {
    const body = asBody(await readJsonBody(req))
    if (typeof body.path !== 'string' || typeof body.reviewed !== 'boolean') {
      throw new HttpError(400, 'invalid-body')
    }
    const path = body.path
    const isReviewed = body.reviewed
    requireFile(await requireTask(ref), path)
    await changeState(ref, state => {
      const others = Object.entries(state.reviewed).filter(([key]) => key !== path)
      const reviewed: Record<string, true> = Object.fromEntries(isReviewed ? [...others, [path, true]] : others)

      return { state: { ...state, reviewed }, result: undefined }
    })

    return { ok: true }
  }

  const createComment = async (req: IncomingMessage, ref: TaskRef) => {
    const draft = parseDraft(await readJsonBody(req))
    requireFile(await requireTask(ref), draft.path)

    return changeState(ref, state => {
      if (state.comments.length >= MAX_COMMENTS_PER_TASK) {
        throw new HttpError(409, 'too-many-comments')
      }
      const comment: ReviewComment = { id: randomUUID(), ...draft, createdAt: store.now() }

      return { state: { ...state, comments: [...state.comments, comment] }, result: comment }
    })
  }

  const editComment = async (req: IncomingMessage, ref: TaskRef, id: string) => {
    const text = parseText(asBody(await readJsonBody(req)).text)
    await requireTask(ref)

    return changeState(ref, state => {
      const current = state.comments.find(comment => comment.id === id)
      if (current === undefined) {
        throw new HttpError(404, 'comment-not-found')
      }
      const updated = { ...current, text }

      return {
        state: { ...state, comments: state.comments.map(comment => (comment.id === id ? updated : comment)) },
        result: updated,
      }
    })
  }

  const deleteComment = async (ref: TaskRef, id: string) => {
    await requireTask(ref)
    await changeState(ref, state => {
      if (!state.comments.some(comment => comment.id === id)) {
        throw new HttpError(404, 'comment-not-found')
      }

      return { state: { ...state, comments: state.comments.filter(comment => comment.id !== id) }, result: undefined }
    })

    return { ok: true }
  }

  const send = async (ref: TaskRef) => {
    const task = await requireTask(ref)
    if (!isSessionAlive(task.session, store.now())) {
      throw new HttpError(409, 'session-ended')
    }
    const messageId = await store.withTaskLock(ref, async () => {
      const state = await store.readState(ref)
      if (state.comments.length === 0) {
        throw new HttpError(400, 'no-comments')
      }
      const text = formatCommentsMessage(
        { ...taskIdentity(task.session, task.review.group), taskId: ref.taskId, files: task.review.files },
        state.comments,
      )
      const message: OutboxMessage = { id: randomUUID(), taskId: ref.taskId, text, createdAt: store.now() }
      await store.writeOutbox(ref.sessionId, message)
      await store.writeState(ref, { ...state, comments: [] })

      return message.id
    })

    return { messageId }
  }

  const discard = async (ref: TaskRef) => {
    const task = await requireTask(ref)
    if (isSessionAlive(task.session, store.now())) {
      throw new HttpError(409, 'session-alive')
    }
    await changeState(ref, state => ({ state: { ...state, discarded: true }, result: undefined }))

    return { ok: true }
  }

  const taskRoute = async (req: IncomingMessage, url: URL, parts: readonly string[]) => {
    const ref = parseTaskRef(parts[1], parts[2])
    const [action, id, ...extra] = parts.slice(3)
    if (extra.length > 0) {
      throw new HttpError(404, 'not-found')
    }
    if (action === undefined) {
      allow(req, 'GET')
      const detail = await store.detail(ref)
      if (detail === null) {
        throw new HttpError(404, 'task-not-found')
      }

      return detail
    }
    if (action === 'file' && id === undefined) {
      allow(req, 'GET')
      const path = url.searchParams.get('path')
      if (path === null || path === '') {
        throw new HttpError(400, 'invalid-path')
      }
      const contents = await store.fileContents(ref, path)
      if (contents === null) {
        throw new HttpError(404, 'file-not-found')
      }

      return contents
    }
    if (action === 'reviewed' && id === undefined) {
      allow(req, 'PUT')

      return setReviewed(req, ref)
    }
    if (action === 'comments' && id === undefined) {
      allow(req, 'POST')

      return createComment(req, ref)
    }
    if (action === 'comments' && id !== undefined) {
      if (!COMMENT_ID_RE.test(id)) {
        throw new HttpError(404, 'comment-not-found')
      }
      if (req.method === 'PATCH') {
        return editComment(req, ref, id)
      }
      allow(req, 'DELETE')

      return deleteComment(ref, id)
    }
    if (action === 'send' && id === undefined) {
      allow(req, 'POST')

      return send(ref)
    }
    if (action === 'discard' && id === undefined) {
      allow(req, 'POST')

      return discard(ref)
    }
    throw new HttpError(404, 'not-found')
  }

  const route = async (req: IncomingMessage, url: URL): Promise<unknown> => {
    const parts = url.pathname.split('/').slice(2)
    const [head] = parts
    if (head === 'inbox' && parts.length === 1) {
      allow(req, 'GET')
      const tasks = await store.inbox()
      const navigate = options.navigation.current
      const response: InboxResponse = navigate === undefined ? { tasks } : { tasks, navigate }

      return response
    }
    if (head === 'window' && parts[1] === 'open' && parts.length === 2) {
      allow(req, 'POST')
      const { sessionId, taskId } = parseOpenRequest(await readJsonBody(req))
      await options.requestOpen(sessionId, taskId)

      return { ok: true }
    }
    if (head === 'tasks' && parts.length >= 3) {
      return taskRoute(req, url, parts)
    }
    throw new HttpError(404, 'not-found')
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const port = options.port()
    if (!isHostAllowed(req.headers.host, port)) {
      throw new HttpError(403, 'forbidden-host')
    }
    if (!isOriginAllowed(req.headers.origin, port)) {
      throw new HttpError(403, 'forbidden-origin')
    }
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
    if (url.pathname !== '/api' && !url.pathname.startsWith('/api/')) {
      await serveStatic(req, res, options.distDir, url.pathname)
      return
    }
    if (url.pathname === '/api/health') {
      allow(req, 'GET')
      sendJson(res, 200, { ok: true })
      return
    }
    if (!isTokenValid(req.headers[TOKEN_HEADER], options.token)) {
      throw new HttpError(401, 'unauthorized')
    }
    const body = await route(req, url)
    sendJson(res, req.method === 'POST' && url.pathname.endsWith('/comments') ? 201 : 200, body)
  }

  const listener = (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.message)
        return
      }
      console.error('revisar: erro na rota', error)
      sendError(res, 500, 'internal')
    })
  }

  return { handle, listener }
}
