import type { On } from 'claude-code'
import { mock } from 'claude-code/testing'
import type { Engine, MockClock, Plugin } from 'claude-code/testing'

import type { Round } from '../types'

export const HOME = '/home/u'
export const CWD = '/home/u/proj'
export const DATA = '/home/u/.cache/claude-revisar'
export const SESSION_DIR = `${DATA}/sessions/sess`
export const SERVER = { port: 47321, token: 'segredo', pid: 1, startedAt: 1 }

type Repo = { toplevel: string; commonDir: string; branch?: string }

type Options = {
  files?: Record<string, string>
  gitHead?: Record<string, string>
  repos?: Repo[]
  systemctl?: number
  isServerUp?: boolean
  inbox?: unknown[]
}

export type World = {
  disk: Map<string, string>
  prompts: { text: string; asUser?: boolean }[]
  commands: string[][]
  requests: { url: string; method: string; headers: Record<string, string>; body?: string }[]
  status: (string | undefined)[]
  inbox: unknown[]
  clock: MockClock
  sessionId: string
}

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/'

export const world = (on: On, options: Options = {}): World => {
  const disk = new Map(Object.entries(options.files ?? {}))
  const gitHead = options.gitHead ?? {}
  const repos = options.repos ?? []
  const state: World = {
    disk,
    prompts: [],
    commands: [],
    requests: [],
    status: [],
    inbox: options.inbox ?? [],
    clock: mock.clock(on, { now: 1_000 }),
    sessionId: 'sess',
  }
  if (options.isServerUp !== false) {
    disk.set(`${DATA}/server.json`, JSON.stringify(SERVER))
  }
  const repoFor = (dir: string) =>
    repos
      .filter(repo => dir === repo.toplevel || dir.startsWith(`${repo.toplevel}/`))
      .sort((a, b) => b.toplevel.length - a.toplevel.length)[0]

  mock.env(on, { HOME })
  on('session.cwd', () => ({ value: CWD }))
  on('session.id', () => ({ value: state.sessionId }))
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('session.end', ($, e) => ({ sessionId: e.sessionId }))
  on('tool.register', ($, e) => ({ value: { tool: `mcp__revisar__${e.name}` } }))
  on('command.register', ($, e) => ({ value: { command: e.name } }))
  on('fs.read', ($, e) => {
    const text = disk.get(e.path)

    return text === undefined ? { deny: `ENOENT: ${e.path}` } : { value: text }
  })
  on('fs.write', ($, e) => {
    disk.set(e.path, e.text)

    return { value: undefined }
  })
  on('fs.exists', ($, e) => ({ value: disk.has(e.path) }))
  on('fs.list', ($, e) => {
    const prefix = `${e.path.replace(/\/+$/, '')}/`
    const names = [...disk.keys()].filter(path => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))

    return names.length === 0
      ? { deny: `ENOENT: ${e.path}` }
      : {
          value: names.map(path => ({
            name: path.slice(prefix.length),
            kind: 'file' as const,
            size: disk.get(path)?.length ?? 0,
            mtimeMs: 1,
            isLink: false,
          })),
        }
  })
  on('fs.stat', ($, e) => ({ value: { kind: 'dir' as const, size: 0, mtimeMs: 1, isLink: false, realPath: e.path } }))
  on('process.run', ($, e) => {
    state.commands.push([...e.argv])
    const ok = (stdout: string) => ({
      value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    const fail = { value: { exitCode: 128, stdout: '', stderr: 'fatal', isStdoutTruncated: false, isStderrTruncated: false } }
    const [command, , dir = '', verb, ...rest] = e.argv
    if (command === 'systemctl') {
      return options.systemctl === undefined || options.systemctl === 0 ? ok('') : { value: { ...fail.value, exitCode: options.systemctl } }
    }
    if (command !== 'git') {
      return fail
    }
    if (verb === 'show') {
      const text = gitHead[`${dir}/${(rest[0] ?? '').replace(/^HEAD:\.\//, '')}`]

      return text === undefined ? fail : ok(text)
    }
    const repo = repoFor(dir)
    if (repo === undefined) {
      return fail
    }
    if (rest.includes('--abbrev-ref')) {
      return ok(`${repo.branch ?? 'main'}\n`)
    }

    return ok(`${repo.toplevel}\n${repo.commonDir}\n`)
  })
  on('http.fetch', ($, e) => {
    const headers = e.init?.headers ?? {}
    state.requests.push({ url: e.url, method: e.init?.method ?? 'GET', headers, ...(e.init?.body === undefined ? {} : { body: e.init.body }) })
    if (options.isServerUp === false) {
      return { deny: 'ECONNREFUSED' }
    }
    const reply = (status: number, body: unknown) => ({ value: { status, ok: status < 400, headers: {}, text: JSON.stringify(body) } })
    if (e.url.endsWith('/api/health')) {
      return reply(200, { ok: true })
    }
    if (headers['x-revisar-token'] !== SERVER.token) {
      return reply(401, { error: 'token' })
    }
    if (e.url.endsWith('/api/inbox')) {
      return reply(200, { tasks: state.inbox })
    }
    if (e.url.endsWith('/api/window/open')) {
      return reply(200, { ok: true })
    }

    return reply(404, {})
  })
  on('ui.status', ($, e) => {
    state.status.push(e.text)

    return { value: undefined }
  })
  on('ui.log', () => ({ value: undefined }))
  on('prompt.submit', ($, e) => {
    const isUser = e.origin?.kind === 'plugin' && e.origin.asUser === true
    state.prompts.push({ text: e.text, ...(isUser ? { asUser: true } : {}) })

    return { text: e.text }
  })

  return state
}

export const dirname = dirOf

export const editResult = (filePath: string, originalFile: string | null, extra: { staged?: boolean } = {}) => ({
  result: {
    filePath,
    oldString: 'x',
    newString: 'y',
    originalFile,
    structuredPatch: [],
    userModified: false,
    replaceAll: false,
    ...extra,
  },
})

export const artifactResult = (url = 'https://claude.ai/artifact/abc') =>
  ({ result: { url, path: '/tmp/x/scratchpad/resumo.html' } }) as never

export const commandRun = (command: string) =>
  ({ command, args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 200 } }) as never

export const startSession = ($: Engine) => $.session.start({ cwd: CWD, surface: 'terminal', isInteractive: true })

export const endSession = ($: Engine, reason = 'logout') => $.session.end({ reason, sessionId: 'sess', resume: {} } as never)

export type Snapshot = {
  open: Round | undefined
  closed: number[] | undefined
  last: number[] | undefined
  delivered: string[] | undefined
}

export const peek: Plugin = {
  name: 'peek',
  register: on => {
    on('tool.call', { tool: 'mcp__peek__state' }, async $ => {
      const [open, closed, last, delivered] = await Promise.all([
        $.state.get({ plugin: 'revisar', key: 'open' } as const),
        $.state.get({ plugin: 'revisar', key: 'closed' } as const),
        $.state.get({ plugin: 'revisar', key: 'last' } as const),
        $.state.get({ plugin: 'revisar', key: 'delivered' } as const),
      ])

      return { result: { open: open.value, closed: closed.value, last: last.value, delivered: delivered.value } }
    })
  },
}

export const snapshot = async ($: Engine): Promise<Snapshot> => {
  const ran = await $.tool.call({ tool: 'mcp__peek__state' })

  return ran.result as Snapshot
}

export const openFiles = async ($: Engine) => (await snapshot($)).open?.files ?? {}
