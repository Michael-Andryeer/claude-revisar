import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'

import { MAX_FILE_BYTES, countReview, isConcluded, isSessionAlive, orderedFiles, overlapKey, taskIdentity } from '../shared/contracts.ts'
import type { BaselineOrigin, CommentSide, FileContents, InboxTask, OutboxMessage, ReviewComment, ReviewFile, ReviewFileEntry, ReviewGroup, ReviewState, SessionInfo, TaskDetail, TaskFile, TaskStatus } from '../shared/contracts.ts'

export const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
export const REVIEW_NAME_RE = /^([1-9]\d{0,9})\.json$/
export const INBOX_LIMIT = 200
const UNCHANGED_CACHE_LIMIT = 5000
const IO_CONCURRENCY = 16
const MAX_TITLE_CHARS = 200
const LINK_RE = /^https?:\/\/\S+$/i
const BINARY_SNIFF_BYTES = 8000

const ORIGINS: readonly BaselineOrigin[] = ['tool', 'bash-hunks', 'git-head', 'missing', 'new']
const SIDES: readonly CommentSide[] = ['original', 'final']

export type CheckedFile = ReviewFileEntry & { isUnchanged: boolean }

export type TaskRecord = {
  session: SessionInfo
  review: ReviewFile
  state: ReviewState
  files: CheckedFile[]
  isAlive: boolean
  status: TaskStatus
  undelivered: number
}

export type TaskRef = { sessionId: string; taskId: number }


export type Collected = {
  sessions: SessionInfo[]
  records: TaskRecord[]
  withInvalidReviews: Set<string>
}

type Loaded = { text: string; isBinary: boolean } | { error: 'too-large' | 'unreadable' | 'missing' }

type FileStamp = { key: string; size: number } | null

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPositiveInteger = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0

const stringOrNull = (value: unknown) => (typeof value === 'string' ? value : null)

const errorCode = (error: unknown) => (isRecord(error) && typeof error.code === 'string' ? error.code : '')

export const normalizeText = (text: string) => text.replace(/\r\n/g, '\n').replace(/\n$/, '')

export const parseSession = (value: unknown, sessionId: string): SessionInfo | null => {
  if (!isRecord(value) || typeof value.heartbeatAt !== 'number') {
    return null
  }

  return {
    sessionId,
    cwd: typeof value.cwd === 'string' ? value.cwd : '',
    project: typeof value.project === 'string' && value.project !== '' ? value.project : sessionId,
    branch: stringOrNull(value.branch),
    worktree: stringOrNull(value.worktree),
    startedAt: typeof value.startedAt === 'number' ? value.startedAt : value.heartbeatAt,
    heartbeatAt: value.heartbeatAt,
    ...(typeof value.endedAt === 'number' ? { endedAt: value.endedAt } : {}),
  }
}

const parseEntry = (value: unknown, index: number): ReviewFileEntry | null => {
  if (!isRecord(value) || typeof value.path !== 'string' || !value.path.startsWith('/')) {
    return null
  }
  const origin = ORIGINS.find(item => item === value.origin)
  if (origin === undefined) {
    return null
  }

  return {
    path: value.path,
    displayPath: typeof value.displayPath === 'string' ? value.displayPath : value.path,
    repoKey: stringOrNull(value.repoKey),
    repoPath: stringOrNull(value.repoPath),
    origin,
    order: typeof value.order === 'number' ? value.order : index,
    ...(typeof value.snapshot === 'string' ? { snapshot: value.snapshot } : {}),
    ...(value.isDeleted === true ? { isDeleted: true } : {}),
    ...(value.important === true ? { important: true } : {}),
    ...(typeof value.note === 'string' ? { note: value.note } : {}),
    ...(typeof value.noteOrder === 'number' ? { noteOrder: value.noteOrder } : {}),
  }
}

const parseGroup = (value: unknown): ReviewGroup | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, MAX_TITLE_CHARS) : ''
  const link = typeof value.link === 'string' && LINK_RE.test(value.link) ? value.link : undefined
  const project = stringOrNull(value.project)

  return {
    root: stringOrNull(value.root),
    project: project === '' ? null : project,
    branch: stringOrNull(value.branch),
    worktree: stringOrNull(value.worktree),
    ...(title === '' ? {} : { title }),
    ...(link === undefined ? {} : { link }),
  }
}

export const parseReview = (value: unknown, sessionId: string, taskId: number): ReviewFile | null => {
  if (!isRecord(value) || typeof value.closedAt !== 'number' || !Array.isArray(value.files)) {
    return null
  }
  const seen = new Set<string>()
  const files: ReviewFileEntry[] = []
  value.files.forEach((raw, index) => {
    const entry = parseEntry(raw, index)
    if (entry !== null && !seen.has(entry.path)) {
      seen.add(entry.path)
      files.push(entry)
    }
  })

  const group = parseGroup(value.group)

  return {
    taskId,
    sessionId,
    closedAt: value.closedAt,
    artifactUrl: typeof value.artifactUrl === 'string' ? value.artifactUrl : '',
    ...(group === undefined ? {} : { group }),
    files,
  }
}

const parseComment = (value: unknown): ReviewComment | null => {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.path !== 'string' ||
    typeof value.text !== 'string' ||
    typeof value.createdAt !== 'number'
  ) {
    return null
  }
  const side = SIDES.find(item => item === value.side)

  return {
    id: value.id,
    path: value.path,
    text: value.text,
    createdAt: value.createdAt,
    ...(isPositiveInteger(value.line) ? { line: value.line } : {}),
    ...(side === undefined ? {} : { side }),
  }
}

export const emptyState = (): ReviewState => ({ reviewed: {}, comments: [] })

export const parseState = (value: unknown): ReviewState => {
  if (!isRecord(value)) {
    return emptyState()
  }
  const reviewed: Record<string, true> = {}
  if (isRecord(value.reviewed)) {
    for (const [path, flag] of Object.entries(value.reviewed)) {
      if (flag === true) {
        reviewed[path] = true
      }
    }
  }
  const comments = Array.isArray(value.comments)
    ? value.comments.map(parseComment).filter((comment): comment is ReviewComment => comment !== null)
    : []

  return { reviewed, comments, ...(value.discarded === true ? { discarded: true } : {}) }
}

const readJson = async (file: string): Promise<unknown> => {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return null
  }
}

export const writeFileAtomic = async (file: string, data: string, mode = 0o644) => {
  await mkdir(dirname(file), { recursive: true })
  const temporary = `${file}.tmp-${randomBytes(6).toString('hex')}`
  try {
    await writeFile(temporary, data, { mode })
    await rename(temporary, file)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

export const mapLimit = async <T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>) => {
  const results: R[] = new Array<R>(items.length)
  const cursor = { next: 0 }
  const worker = async () => {
    while (cursor.next < items.length) {
      const index = cursor.next++
      results[index] = await work(items[index] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))

  return results
}

const listDir = async (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => [])

const stampOf = async (file: string): Promise<FileStamp> => {
  try {
    const info = await stat(file)

    return info.isFile() ? { key: `${info.mtimeMs}:${info.size}`, size: info.size } : null
  } catch {
    return null
  }
}

const readLimited = async (file: string): Promise<Loaded> => {
  try {
    const info = await stat(file)
    if (!info.isFile()) {
      return { error: 'unreadable' }
    }
    if (info.size > MAX_FILE_BYTES) {
      return { error: 'too-large' }
    }
    const buffer = await readFile(file)
    if (buffer.length > MAX_FILE_BYTES) {
      return { error: 'too-large' }
    }

    return { text: buffer.toString('utf8'), isBinary: buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0) }
  } catch (error) {
    return { error: errorCode(error) === 'ENOENT' ? 'missing' : 'unreadable' }
  }
}

const EMPTY: Loaded = { text: '', isBinary: false }

const languageByExtension: Record<string, string> = {
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  mdx: 'markdown',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  rb: 'ruby',
  php: 'php',
  swift: 'swift',
  lua: 'lua',
  ini: 'ini',
  graphql: 'graphql',
  gql: 'graphql',
}

export const languageFor = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (name === 'dockerfile' || name.startsWith('dockerfile.') || name.endsWith('.dockerfile')) {
    return 'dockerfile'
  }
  const dot = name.lastIndexOf('.')

  return dot <= 0 ? 'plaintext' : (languageByExtension[name.slice(dot + 1)] ?? 'plaintext')
}

const taskKey = (ref: TaskRef) => `${ref.sessionId}/${ref.taskId}`

export const isVisibleInInbox = (record: TaskRecord) =>
  record.state.discarded !== true && (record.status === 'pending' || record.isAlive)

export const toInboxTask = (record: TaskRecord): InboxTask => {
  const { total, reviewed } = countReview(record.files, record.state.reviewed)

  return {
    sessionId: record.session.sessionId,
    taskId: record.review.taskId,
    ...taskIdentity(record.session, record.review.group),
    closedAt: record.review.closedAt,
    artifactUrl: record.review.artifactUrl,
    isAlive: record.isAlive,
    status: record.status,
    reviewed,
    total,
    comments: record.state.comments.length,
    undelivered: record.undelivered,
  }
}

const byInboxOrder = (a: InboxTask, b: InboxTask) =>
  (a.status === b.status ? 0 : a.status === 'pending' ? -1 : 1) ||
  b.closedAt - a.closedAt ||
  a.sessionId.localeCompare(b.sessionId) ||
  a.taskId - b.taskId

export const buildInbox = (records: readonly TaskRecord[]): InboxTask[] =>
  records.filter(isVisibleInInbox).map(toInboxTask).sort(byInboxOrder).slice(0, INBOX_LIMIT)

export const overlapIndex = (records: readonly TaskRecord[]) => {
  const index = new Map<string, TaskRef[]>()
  for (const record of records) {
    if (record.state.discarded === true || record.status !== 'pending') {
      continue
    }
    const ref = { sessionId: record.session.sessionId, taskId: record.review.taskId }
    for (const file of record.files) {
      if (file.isUnchanged) {
        continue
      }
      const key = overlapKey(file)
      const list = index.get(key) ?? []
      if (!list.some(item => taskKey(item) === taskKey(ref))) {
        list.push(ref)
      }
      index.set(key, list)
    }
  }

  return index
}

export const buildDetail = (record: TaskRecord, records: readonly TaskRecord[]): TaskDetail => {
  const index = overlapIndex(records)
  const self = taskKey({ sessionId: record.session.sessionId, taskId: record.review.taskId })
  const files = orderedFiles(record.files).map(file => ({
    ...file,
    isReviewed: record.state.reviewed[file.path] === true,
    overlaps: (index.get(overlapKey(file)) ?? []).filter(other => taskKey(other) !== self),
  }))

  return { ...toInboxTask(record), files, comments: record.state.comments }
}

export type StoreOptions = { home: string; now?: () => number; cacheMs?: number }

export type Store = ReturnType<typeof createStore>

export const createStore = ({ home, now = Date.now, cacheMs = 1000 }: StoreOptions) => {
  const sessionsDir = join(home, 'sessions')
  const sessionDir = (sessionId: string) => join(sessionsDir, sessionId)
  const reviewFile = (ref: TaskRef) => join(sessionDir(ref.sessionId), 'reviews', `${ref.taskId}.json`)
  const stateFile = (ref: TaskRef) => join(sessionDir(ref.sessionId), 'reviews', `${ref.taskId}.state.json`)
  const outboxDir = (sessionId: string) => join(sessionDir(sessionId), 'outbox')

  const unchangedCache = new Map<string, boolean>()
  const locks = new Map<string, Promise<unknown>>()
  const memo: { promise: Promise<Collected> | null; at: number } = { promise: null, at: 0 }

  const invalidate = () => {
    memo.promise = null
  }

  const confinedSnapshot = async (sessionId: string, snapshot: string): Promise<string | null> => {
    const root = resolve(sessionDir(sessionId))
    const target = resolve(snapshot)
    if (!target.startsWith(root + sep)) {
      return null
    }
    try {
      const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)])

      return realTarget.startsWith(realRoot + sep) ? realTarget : null
    } catch {
      return null
    }
  }

  const loadOriginal = async (sessionId: string, entry: ReviewFileEntry): Promise<Loaded> => {
    if (entry.origin === 'new' || entry.origin === 'missing' || entry.snapshot === undefined) {
      return EMPTY
    }
    const target = await confinedSnapshot(sessionId, entry.snapshot)
    if (target === null) {
      return { error: 'unreadable' }
    }
    const loaded = await readLimited(target)

    return 'error' in loaded && loaded.error === 'missing' ? { error: 'unreadable' } : loaded
  }

  const loadFinal = async (entry: ReviewFileEntry): Promise<Loaded> => {
    if (entry.isDeleted === true) {
      return EMPTY
    }
    const loaded = await readLimited(entry.path)

    return 'error' in loaded && loaded.error === 'missing' ? EMPTY : loaded
  }

  const remember = (key: string, value: boolean) => {
    unchangedCache.delete(key)
    unchangedCache.set(key, value)
    if (unchangedCache.size > UNCHANGED_CACHE_LIMIT) {
      const oldest = unchangedCache.keys().next().value
      if (oldest !== undefined) {
        unchangedCache.delete(oldest)
      }
    }
  }

  const isUnchanged = async (sessionId: string, entry: ReviewFileEntry): Promise<boolean> => {
    const hasBaseline = !(entry.origin === 'new' || entry.origin === 'missing' || entry.snapshot === undefined)
    const snapshotPath = hasBaseline && entry.snapshot !== undefined ? resolve(entry.snapshot) : null
    const [finalStamp, originalStamp] = await Promise.all([
      entry.isDeleted === true ? null : stampOf(entry.path),
      snapshotPath === null ? null : stampOf(snapshotPath),
    ])
    if ((finalStamp?.size ?? 0) > MAX_FILE_BYTES || (originalStamp?.size ?? 0) > MAX_FILE_BYTES) {
      return false
    }
    const key = [
      sessionId,
      entry.path,
      entry.isDeleted === true ? 'deleted' : (finalStamp?.key ?? 'none'),
      entry.origin,
      entry.snapshot ?? '',
      originalStamp?.key ?? 'none',
    ].join('\0')
    const cached = unchangedCache.get(key)
    if (cached !== undefined) {
      return cached
    }
    const [original, final] = await Promise.all([loadOriginal(sessionId, entry), loadFinal(entry)])
    const value = 'text' in original && 'text' in final && normalizeText(original.text) === normalizeText(final.text)
    remember(key, value)

    return value
  }

  const readSession = async (sessionId: string) =>
    SESSION_ID_RE.test(sessionId) ? parseSession(await readJson(join(sessionDir(sessionId), 'session.json')), sessionId) : null

  const readReview = async (ref: TaskRef) =>
    SESSION_ID_RE.test(ref.sessionId) && isPositiveInteger(ref.taskId)
      ? parseReview(await readJson(reviewFile(ref)), ref.sessionId, ref.taskId)
      : null

  const readState = async (ref: TaskRef) => parseState(await readJson(stateFile(ref)))

  const undeliveredByTask = async (sessionId: string) => {
    const entries = await listDir(outboxDir(sessionId))
    const names = new Set(entries.map(entry => entry.name))
    const pending = entries
      .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
      .map(entry => entry.name.slice(0, -'.json'.length))
      .filter(id => !names.has(`${id}.ack`))
    const messages = await mapLimit(pending, IO_CONCURRENCY, id => readJson(join(outboxDir(sessionId), `${id}.json`)))
    const counts = new Map<number, number>()
    for (const message of messages) {
      if (isRecord(message) && isPositiveInteger(message.taskId)) {
        counts.set(message.taskId, (counts.get(message.taskId) ?? 0) + 1)
      }
    }

    return counts
  }

  const listSessionIds = async () =>
    (await listDir(sessionsDir))
      .filter(entry => entry.isDirectory() && SESSION_ID_RE.test(entry.name))
      .map(entry => entry.name)

  const listTaskIds = async (sessionId: string) =>
    (await listDir(join(sessionDir(sessionId), 'reviews')))
      .filter(entry => entry.isFile())
      .map(entry => REVIEW_NAME_RE.exec(entry.name)?.[1])
      .filter((id): id is string => id !== undefined)
      .map(Number)

  const collectFresh = async (): Promise<Collected> => {
    const at = now()
    const ids = await listSessionIds()
    const scanned = await mapLimit(ids, IO_CONCURRENCY, async sessionId => {
      const session = await readSession(sessionId)
      if (session === null) {
        return null
      }
      const [taskIds, undelivered] = await Promise.all([listTaskIds(sessionId), undeliveredByTask(sessionId)])

      return { session, taskIds, undelivered }
    })
    const sessions = scanned.filter(item => item !== null)
    const refs = sessions.flatMap(item => item.taskIds.map(taskId => ({ item, taskId })))
    const loaded = await mapLimit(refs, IO_CONCURRENCY, async ({ item, taskId }) => {
      const ref = { sessionId: item.session.sessionId, taskId }
      const [review, state] = await Promise.all([readReview(ref), readState(ref)])

      return { item, taskId, review, state }
    })
    const withInvalidReviews = new Set(loaded.filter(item => item.review === null).map(item => item.item.session.sessionId))
    const valid = loaded.flatMap(({ item, review, state, taskId }) =>
      review === null ? [] : [{ session: item.session, review, state, undelivered: item.undelivered.get(taskId) ?? 0 }],
    )
    const checks = valid.flatMap(task => task.review.files.map(entry => ({ sessionId: task.session.sessionId, entry })))
    const flags = await mapLimit(checks, IO_CONCURRENCY, check => isUnchanged(check.sessionId, check.entry))
    const cursor = { index: 0 }
    const records = valid.map((task): TaskRecord => {
      const files = task.review.files.map(entry => ({ ...entry, isUnchanged: flags[cursor.index++] ?? false }))

      return {
        ...task,
        files,
        isAlive: isSessionAlive(task.session, at),
        status: isConcluded(files, task.state.reviewed) ? 'concluded' : 'pending',
      }
    })

    return { sessions: sessions.map(item => item.session), records, withInvalidReviews }
  }

  const collect = (): Promise<Collected> => {
    if (memo.promise !== null && (memo.at === 0 || Date.now() - memo.at < cacheMs)) {
      return memo.promise
    }
    const promise = collectFresh()
    memo.promise = promise
    memo.at = 0
    void promise.then(
      () => {
        if (memo.promise === promise) {
          memo.at = Date.now()
        }
      },
      () => {
        if (memo.promise === promise) {
          memo.promise = null
        }
      },
    )

    return promise
  }

  const inbox = async () => buildInbox((await collect()).records)

  const detail = async (ref: TaskRef): Promise<TaskDetail | null> => {
    const { records } = await collect()
    const record = records.find(item => item.session.sessionId === ref.sessionId && item.review.taskId === ref.taskId)

    return record === undefined ? null : buildDetail(record, records)
  }

  const findTask = async (ref: TaskRef) => {
    const [session, review] = await Promise.all([readSession(ref.sessionId), readReview(ref)])

    return session === null || review === null ? null : { session, review }
  }

  const fileContents = async (ref: TaskRef, path: string): Promise<FileContents | null> => {
    const task = await findTask(ref)
    const entry = task?.review.files.find(file => file.path === path)
    if (entry === undefined) {
      return null
    }
    const [original, final] = await Promise.all([loadOriginal(ref.sessionId, entry), loadFinal(entry)])
    if (!('text' in original) || !('text' in final)) {
      const isTooLarge = [original, final].some(item => 'error' in item && item.error === 'too-large')

      return { error: isTooLarge ? 'too-large' : 'unreadable' }
    }
    if (original.isBinary || final.isBinary) {
      return { error: 'unreadable' }
    }

    return { original: original.text, final: final.text, language: languageFor(entry.path) }
  }

  const withTaskLock = async <T>(ref: TaskRef, work: () => Promise<T>): Promise<T> => {
    const key = taskKey(ref)
    const previous = locks.get(key) ?? Promise.resolve()
    const run = previous.then(work)
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    locks.set(key, settled)
    try {
      return await run
    } finally {
      if (locks.get(key) === settled) {
        locks.delete(key)
      }
    }
  }

  const writeState = async (ref: TaskRef, state: ReviewState) => {
    await writeFileAtomic(stateFile(ref), `${JSON.stringify(state, null, 2)}\n`)
    invalidate()
  }

  const writeOutbox = async (sessionId: string, message: OutboxMessage) => {
    await writeFileAtomic(join(outboxDir(sessionId), `${message.id}.json`), `${JSON.stringify(message, null, 2)}\n`)
    invalidate()
  }

  const removeSession = async (sessionId: string) => {
    if (!SESSION_ID_RE.test(sessionId)) {
      return
    }
    await rm(sessionDir(sessionId), { recursive: true, force: true })
    invalidate()
  }

  return {
    home,
    sessionsDir,
    now,
    collect,
    collectFresh,
    inbox,
    detail,
    findTask,
    fileContents,
    readSession,
    readReview,
    readState,
    writeState,
    writeOutbox,
    withTaskLock,
    removeSession,
    invalidate,
    isUnchanged,
  }
}
