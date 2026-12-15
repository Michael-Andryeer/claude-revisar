import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import type { ReviewFile, ReviewFileEntry, ReviewState, SessionInfo } from '../shared/contracts.ts'

export const NOW = 1_800_000_000_000
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

export const makeHome = () => mkdtemp(join(tmpdir(), 'revisar-test-'))

export const removeHome = (home: string) => rm(home, { recursive: true, force: true })

export const writeJson = async (file: string, value: unknown) => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify(value))
}

export const writeText = async (file: string, text: string | Buffer) => {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, text)
}

export const listTree = async (dir: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])

  return entries.filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name))
}

export const fixtures = (home: string) => {
  const sessionDir = (sessionId: string) => join(home, 'sessions', sessionId)

  return {
    sessionDir,
    session: (sessionId: string, extra: Partial<SessionInfo> = {}) =>
      writeJson(join(sessionDir(sessionId), 'session.json'), {
        sessionId,
        cwd: '/repo',
        project: 'api',
        branch: 'main',
        worktree: null,
        startedAt: NOW - 10 * MINUTE,
        heartbeatAt: NOW,
        ...extra,
      } satisfies SessionInfo),
    source: async (relative: string, text: string | Buffer) => {
      const path = join(home, 'work', relative)
      await writeText(path, text)

      return path
    },
    snapshot: async (sessionId: string, name: string, text: string | Buffer) => {
      const path = join(sessionDir(sessionId), 'snapshots', name)
      await writeText(path, text)

      return path
    },
    review: (sessionId: string, taskId: number, files: ReviewFileEntry[], extra: Partial<ReviewFile> = {}) =>
      writeJson(join(sessionDir(sessionId), 'reviews', `${taskId}.json`), {
        taskId,
        sessionId,
        closedAt: NOW - MINUTE,
        artifactUrl: `https://claude.ai/artifact/${sessionId}-${taskId}`,
        files,
        ...extra,
      } satisfies ReviewFile),
    state: (sessionId: string, taskId: number, state: ReviewState) =>
      writeJson(join(sessionDir(sessionId), 'reviews', `${taskId}.state.json`), state),
  }
}

export const entry = (path: string, extra: Partial<ReviewFileEntry> = {}): ReviewFileEntry => ({
  path,
  displayPath: path.slice(path.lastIndexOf('/') + 1),
  repoKey: null,
  repoPath: null,
  origin: 'new',
  order: 0,
  ...extra,
})

// http.request cru: o fetch não deixa trocar o Host nem mandar caminho com "..".
export const rawRequest = (port: number, options: { path: string; host?: string; method?: string; headers?: Record<string, string> }) =>
  new Promise<{ status: number; body: string; headers: Record<string, unknown> }>((done, fail) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path: options.path,
        method: options.method ?? 'GET',
        headers: { host: options.host ?? `127.0.0.1:${port}`, ...options.headers },
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }))
      },
    )
    req.on('error', fail)
    req.end()
  })
