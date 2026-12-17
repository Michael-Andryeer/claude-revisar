import { readFile, stat, utimes, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { MAX_FILE_BYTES, TOKEN_HEADER, formatCommentsMessage } from '../shared/contracts.ts'
import type { InboxTask, ReviewComment, ReviewFileEntry } from '../shared/contracts.ts'
import { startServer } from './index.ts'
import { MINUTE, NOW, entry, fixtures, listTree, makeHome, rawRequest, removeHome, writeText } from './testkit.ts'
import type { Runner } from './window.ts'

type App = Awaited<ReturnType<typeof startServer>>

const state: { home: string; app: App | null; paths: Record<string, string>; runs: string[][]; launches: string[][] } = {
  home: '',
  app: null,
  paths: {},
  runs: [],
  launches: [],
}

const hyprClients = { json: '[]', isMissing: false }

const runner: Runner = {
  run: async (command, args) => {
    state.runs.push([command, ...args])
    if (hyprClients.isMissing) {
      throw new Error('spawn hyprctl ENOENT')
    }

    return args[0] === 'clients' ? { code: 0, stdout: hyprClients.json } : { code: 0, stdout: 'ok' }
  },
  launch: (command, args) => {
    state.launches.push([command, ...args])
  },
}

const app = () => {
  if (state.app === null) {
    throw new Error('server not started')
  }

  return state.app
}

const call = async (path: string, init: { method?: string; body?: unknown; token?: string | null } = {}): Promise<{ status: number; json: any }> => {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (init.token !== null) {
    headers[TOKEN_HEADER] = init.token ?? app().token
  }
  const response = await fetch(`http://127.0.0.1:${app().port}${path}`, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  })
  const text = await response.text()

  return { status: response.status, json: text === '' ? null : JSON.parse(text) }
}

const inbox = async () => (await call('/api/inbox')).json as { tasks: InboxTask[]; navigate?: { sessionId: string; taskId: number; nonce: string } }

const keys = (tasks: InboxTask[]) => tasks.map(task => `${task.sessionId}/${task.taskId}:${task.status}`)

// Cenário base:
//   A (viva)  tarefa 1 pendente (a.ts mudou, same.ts igual a menos de CRLF, new.ts novo), tarefa 2 concluída
//   B (morta) tarefa 1 pendente, tarefa 2 concluída (some), tarefa 3 descartada (some)
//   C (viva, worktree) tarefa 1 pendente, mesmo repoKey + repoPath de A/1 a.ts (sobreposição)
const seed = async (home: string) => {
  const f = fixtures(home)
  const paths = {
    a: await f.source('a.ts', 'const a = 2\n'),
    same: await f.source('same.ts', 'x\ny'),
    added: await f.source('new.ts', 'novo\n'),
    b: await f.source('b.ts', 'b\n'),
    c: await f.source('c.ts', 'c\n'),
    d: await f.source('d.ts', 'd\n'),
    e: await f.source('e.ts', 'e\n'),
    wt: await f.source('wt/src/a.ts', 'const a = 3\n'),
  }
  await f.session('A', { project: 'api', branch: 'main' })
  await f.session('B', { project: 'web', branch: 'feat', heartbeatAt: NOW - 5 * MINUTE, endedAt: NOW - 5 * MINUTE })
  await f.session('C', { project: 'api', branch: 'feat-limite', worktree: '/wt' })
  const shared = { repoKey: '/repo/.git', repoPath: 'src/a.ts' }
  await f.review(
    'A',
    1,
    [
      entry(paths.a, { ...shared, origin: 'tool', snapshot: await f.snapshot('A', 'a', 'const a = 1\n'), order: 0 }),
      entry(paths.same, { origin: 'tool', snapshot: await f.snapshot('A', 'same', 'x\r\ny\r\n'), order: 1 }),
      entry(paths.added, { order: 2, important: true, noteOrder: 0, note: 'arquivo novo' }),
    ],
    { closedAt: NOW - 3 * MINUTE },
  )
  await f.review('A', 2, [entry(paths.b)], { closedAt: NOW - MINUTE })
  await f.state('A', 2, { reviewed: { [paths.b]: true }, comments: [] })
  await f.review('B', 1, [entry(paths.c)], { closedAt: NOW - 2 * MINUTE })
  await f.review('B', 2, [entry(paths.d)], { closedAt: NOW - 30_000 })
  await f.state('B', 2, { reviewed: { [paths.d]: true }, comments: [] })
  await f.review('B', 3, [entry(paths.e)], { closedAt: NOW - 10_000 })
  await f.state('B', 3, { reviewed: {}, comments: [], discarded: true })
  await f.review(
    'C',
    1,
    [entry(paths.wt, { ...shared, origin: 'tool', snapshot: await f.snapshot('C', 'a', 'const a = 1\n') })],
    { closedAt: NOW - 4 * MINUTE },
  )

  return paths
}

beforeEach(async () => {
  state.home = await makeHome()
  state.paths = await seed(state.home)
  state.runs = []
  state.launches = []
  hyprClients.json = '[]'
  hyprClients.isMissing = false
  state.app = await startServer({
    home: state.home,
    port: 0,
    now: () => NOW,
    runner,
    spawner: async () => '',
    cacheMs: 0,
    distDir: join(state.home, 'dist'),
  })
})

afterEach(async () => {
  await state.app?.close()
  state.app = null
  await removeHome(state.home)
})

const paths = () => state.paths as Record<'a' | 'same' | 'added' | 'b' | 'c' | 'd' | 'e' | 'wt', string>

describe('segurança', () => {
  test('health responde sem token', async () => {
    expect(await call('/api/health', { token: null })).toEqual({ status: 200, json: { ok: true } })
  })

  test('401 sem token ou com token errado', async () => {
    expect((await call('/api/inbox', { token: null })).status).toBe(401)
    expect((await call('/api/inbox', { token: 'x'.repeat(64) })).status).toBe(401)
    expect((await call('/api/tasks/A/1/send', { method: 'POST', token: null })).status).toBe(401)
  })

  test('403 com Host de outro domínio, mesmo com token (DNS rebinding)', async () => {
    const response = await rawRequest(app().port, {
      path: '/api/inbox',
      host: `evil.com:${app().port}`,
      headers: { [TOKEN_HEADER]: app().token },
    })
    expect(response.status).toBe(403)
    expect((await rawRequest(app().port, { path: '/', host: `evil.com:${app().port}` })).status).toBe(403)
    expect((await rawRequest(app().port, { path: '/api/health', host: 'localhost:1' })).status).toBe(403)
    expect((await rawRequest(app().port, { path: '/api/health', host: `localhost:${app().port}` })).status).toBe(200)
  })

  test('403 com Origin de outro site', async () => {
    const response = await rawRequest(app().port, {
      path: '/api/inbox',
      headers: { [TOKEN_HEADER]: app().token, origin: 'http://evil.com' },
    })
    expect(response.status).toBe(403)
    const same = await rawRequest(app().port, {
      path: '/api/inbox',
      headers: { [TOKEN_HEADER]: app().token, origin: `http://127.0.0.1:${app().port}` },
    })
    expect(same.status).toBe(200)
  })

  test('413 para corpo acima de 64 KiB', async () => {
    const body = JSON.stringify({ path: paths().a, text: 'x'.repeat(70 * 1024) })
    expect((await call('/api/tasks/A/1/comments', { method: 'POST', body })).status).toBe(413)
  })

  test('413 também para corpo chunked sem content-length', async () => {
    const status = await new Promise<number>((done, fail) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: app().port,
          path: '/api/tasks/A/1/comments',
          method: 'POST',
          headers: { [TOKEN_HEADER]: app().token, 'transfer-encoding': 'chunked' },
        },
        res => {
          res.resume()
          done(res.statusCode ?? 0)
        },
      )
      req.on('error', fail)
      for (let chunk = 0; chunk < 10; chunk++) {
        req.write('x'.repeat(8 * 1024))
      }
      req.end()
    })
    expect(status).toBe(413)
  })

  test('404 para caminho fora da revisão e 400 para parâmetros inválidos', async () => {
    const outside = await call(`/api/tasks/A/1/file?path=${encodeURIComponent('/etc/passwd')}`)
    expect(outside).toEqual({ status: 404, json: { error: 'file-not-found' } })
    const otherTask = await call(`/api/tasks/A/2/file?path=${encodeURIComponent(paths().a)}`)
    expect(otherTask.status).toBe(404)
    expect((await call('/api/tasks/A/9')).status).toBe(404)
    expect((await call('/api/tasks/Z/1')).status).toBe(404)
    expect((await call('/api/tasks/A/0')).status).toBe(400)
    expect((await call('/api/tasks/A.b/1')).status).toBe(400)
    expect((await call('/api/tasks/A/1', { method: 'DELETE' })).status).toBe(405)
  })

  test('server.json com modo 0600 e removido no encerramento', async () => {
    const file = join(state.home, 'server.json')
    const info = JSON.parse(await readFile(file, 'utf8'))
    expect(info).toMatchObject({ port: app().port, token: app().token, pid: process.pid, startedAt: NOW })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    await app().close()
    state.app = null
    await expect(stat(file)).rejects.toThrow()
  })
})

describe('arquivos estáticos', () => {
  test('sem build, a raiz mostra o aviso com os cabeçalhos de segurança', async () => {
    const response = await rawRequest(app().port, { path: '/' })
    expect(response.status).toBe(200)
    expect(response.body).toContain('npm run build')
    expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'")
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect(response.headers['referrer-policy']).toBe('no-referrer')
  })

  test('serve a build e bloqueia path traversal', async () => {
    await writeText(join(state.home, 'dist', 'index.html'), '<title>Revisões</title>')
    await writeText(join(state.home, 'dist', 'assets', 'app-1.js'), 'console.log(1)')
    const index = await rawRequest(app().port, { path: '/' })
    expect(index.body).toBe('<title>Revisões</title>')
    const asset = await rawRequest(app().port, { path: '/assets/app-1.js' })
    expect(asset.headers['content-type']).toContain('javascript')
    expect(asset.headers['cache-control']).toContain('immutable')
    for (const path of ['/../server.json', '/%2e%2e/server.json', '/assets/..%2f..%2fserver.json', '/..%5cserver.json']) {
      const response = await rawRequest(app().port, { path })
      expect(response.status).toBe(404)
      expect(response.body).not.toContain(app().token)
    }
  })
})

describe('caixa de entrada', () => {
  test('pendentes primeiro, mais novas antes; concluídas de sessão morta e descartadas somem', async () => {
    const { tasks } = await inbox()
    expect(keys(tasks)).toEqual(['B/1:pending', 'A/1:pending', 'C/1:pending', 'A/2:concluded'])
    const dead = tasks.find(task => task.sessionId === 'B')
    expect(dead).toMatchObject({ isAlive: false, project: 'web', branch: 'feat' })
    expect(tasks.find(task => task.sessionId === 'C')).toMatchObject({ isAlive: true, worktree: '/wt' })
  })

  test('revisão com grupo usa projeto, branch, worktree, título e link do grupo', async () => {
    const f = fixtures(state.home)
    await f.review('A', 3, [entry(paths().c)], {
      closedAt: NOW - 3_000,
      group: {
        root: '/repo/.worktrees/vyr-82',
        project: 'vyora',
        branch: 'feat/vyr-82-agenda',
        worktree: '/repo/.worktrees/vyr-82',
        title: 'VYR-82 · Agenda da oferta (PR #58)',
        link: 'https://github.com/o/r/pull/58',
      },
    })
    await f.review('A', 4, [entry(paths().d)], {
      closedAt: NOW - 3_000,
      group: { root: null, project: null, branch: null, worktree: null },
    })
    const { tasks } = await inbox()
    expect(tasks.find(task => task.sessionId === 'A' && task.taskId === 3)).toMatchObject({
      project: 'vyora',
      branch: 'feat/vyr-82-agenda',
      worktree: '/repo/.worktrees/vyr-82',
      title: 'VYR-82 · Agenda da oferta (PR #58)',
      link: 'https://github.com/o/r/pull/58',
    })
    const loose = tasks.find(task => task.sessionId === 'A' && task.taskId === 4)
    expect(loose).toMatchObject({ project: 'api', branch: null, worktree: null })
    expect(loose).not.toHaveProperty('title')
    const old = tasks.find(task => task.sessionId === 'A' && task.taskId === 1)
    expect(old).toMatchObject({ project: 'api', branch: 'main', worktree: null })
    expect(old).not.toHaveProperty('link')
    expect((await call('/api/tasks/A/3')).json).toMatchObject({ branch: 'feat/vyr-82-agenda', title: 'VYR-82 · Agenda da oferta (PR #58)' })
  })

  test('arquivo sem diferença final não conta no total', async () => {
    const { tasks } = await inbox()
    expect(tasks.find(task => task.sessionId === 'A' && task.taskId === 1)).toMatchObject({ reviewed: 0, total: 2 })
  })

  test('limita a 200 tarefas', async () => {
    const f = fixtures(state.home)
    await f.session('MUITAS')
    for (let taskId = 1; taskId <= 205; taskId++) {
      await f.review('MUITAS', taskId, [], { closedAt: NOW - taskId })
    }
    expect((await inbox()).tasks).toHaveLength(200)
  })

  test('revisão com JSON pela metade é ignorada até ficar completa', async () => {
    const file = join(fixtures(state.home).sessionDir('A'), 'reviews', '7.json')
    await writeText(file, '{"taskId": 7, "files": [')
    expect(keys((await inbox()).tasks)).not.toContain('A/7:concluded')
    await fixtures(state.home).review('A', 7, [])
    expect(keys((await inbox()).tasks)).toContain('A/7:concluded')
  })
})

describe('detalhe e conteúdo', () => {
  test('arquivos ordenados (importantes primeiro), sem diferença marcado, sobreposição entre worktrees', async () => {
    const { status, json } = await call('/api/tasks/A/1')
    expect(status).toBe(200)
    expect(json.files.map((file: ReviewFileEntry) => file.path)).toEqual([paths().added, paths().a, paths().same])
    expect(json.files.map((file: { isUnchanged: boolean }) => file.isUnchanged)).toEqual([false, false, true])
    expect(json.files[1].overlaps).toEqual([{ sessionId: 'C', taskId: 1 }])
    expect(json.files[0].overlaps).toEqual([])
    const worktree = await call('/api/tasks/C/1')
    expect(worktree.json.files[0].overlaps).toEqual([{ sessionId: 'A', taskId: 1 }])
  })

  test('tarefa concluída não gera sobreposição', async () => {
    await call('/api/tasks/C/1/reviewed', { method: 'PUT', body: { path: paths().wt, reviewed: true } })
    const { json } = await call('/api/tasks/A/1')
    expect(json.files[1].overlaps).toEqual([])
  })

  test('conteúdo original e final com linguagem', async () => {
    const changed = await call(`/api/tasks/A/1/file?path=${encodeURIComponent(paths().a)}`)
    expect(changed.json).toEqual({ original: 'const a = 1\n', final: 'const a = 2\n', language: 'typescript' })
    const added = await call(`/api/tasks/A/1/file?path=${encodeURIComponent(paths().added)}`)
    expect(added.json).toEqual({ original: '', final: 'novo\n', language: 'typescript' })
  })

  test('arquivo grande, binário e snapshot fora da sessão', async () => {
    const f = fixtures(state.home)
    const big = await f.source('big.txt', Buffer.alloc(MAX_FILE_BYTES + 1, 'a'))
    const binary = await f.source('img.png', Buffer.from([0x89, 0x50, 0x00, 0x01]))
    const escaped = await f.source('escaped.ts', 'segredo\n')
    await f.source('leak.ts', 'segredo\n')
    await f.session('D')
    await f.review('D', 1, [
      entry(big, { order: 0 }),
      entry(binary, { order: 1 }),
      entry(escaped, { origin: 'tool', snapshot: `${f.sessionDir('D')}/../../work/leak.ts`, order: 2 }),
    ])
    const contents = async (path: string) => (await call(`/api/tasks/D/1/file?path=${encodeURIComponent(path)}`)).json
    expect(await contents(big)).toEqual({ error: 'too-large' })
    expect(await contents(binary)).toEqual({ error: 'unreadable' })
    expect(await contents(escaped)).toEqual({ error: 'unreadable' })
    const { json } = await call('/api/tasks/D/1')
    expect(json.files.map((file: { isUnchanged: boolean }) => file.isUnchanged)).toEqual([false, false, false])
  })

  test('isUnchanged acompanha a mudança do arquivo (cache por mtime e tamanho)', async () => {
    const before = await call('/api/tasks/A/1')
    expect(before.json.files[1].isUnchanged).toBe(false)
    await writeFile(paths().a, 'const a = 1\r\n')
    const later = new Date(NOW + MINUTE)
    await utimes(paths().a, later, later)
    const after = await call('/api/tasks/A/1')
    expect(after.json.files[1].isUnchanged).toBe(true)
    expect((await inbox()).tasks.find(task => task.sessionId === 'A' && task.taskId === 1)).toMatchObject({ total: 1 })
  })
})

describe('revisado', () => {
  test('marcar todos os arquivos com diferença conclui a tarefa; desmarcar volta a pendente', async () => {
    for (const path of [paths().a, paths().added]) {
      expect((await call('/api/tasks/A/1/reviewed', { method: 'PUT', body: { path, reviewed: true } })).status).toBe(200)
    }
    const done = (await inbox()).tasks.find(task => task.sessionId === 'A' && task.taskId === 1)
    expect(done).toMatchObject({ status: 'concluded', reviewed: 2, total: 2 })
    await call('/api/tasks/A/1/reviewed', { method: 'PUT', body: { path: paths().a, reviewed: false } })
    const { json } = await call('/api/tasks/A/1')
    expect(json).toMatchObject({ status: 'pending', reviewed: 1 })
    expect(json.files.map((file: { isReviewed: boolean }) => file.isReviewed)).toEqual([true, false, false])
  })

  test('rejeita caminho fora da revisão e corpo inválido', async () => {
    expect((await call('/api/tasks/A/1/reviewed', { method: 'PUT', body: { path: '/etc/passwd', reviewed: true } })).status).toBe(404)
    expect((await call('/api/tasks/A/1/reviewed', { method: 'PUT', body: { path: paths().a, reviewed: 'yes' } })).status).toBe(400)
    expect((await call('/api/tasks/A/1/reviewed', { method: 'PUT', body: '{nope' })).status).toBe(400)
  })
})

describe('comentários', () => {
  const post = (body: unknown) => call('/api/tasks/A/1/comments', { method: 'POST', body })

  test('cria, edita e apaga', async () => {
    const line = await post({ path: paths().a, line: 1, text: '  e se for zero?  ' })
    expect(line.status).toBe(201)
    expect(line.json).toMatchObject({ path: paths().a, line: 1, side: 'final', text: 'e se for zero?', createdAt: NOW })
    const file = await post({ path: paths().added, text: 'faltou teste', side: 'original' })
    expect(file.json).not.toHaveProperty('line')
    expect(file.json).not.toHaveProperty('side')
    const original = await post({ path: paths().a, line: 3, side: 'original', text: 'por que tirar?' })
    expect(original.json.side).toBe('original')

    const edited = await call(`/api/tasks/A/1/comments/${line.json.id}`, { method: 'PATCH', body: { text: 'e se for negativo?' } })
    expect(edited.json).toMatchObject({ id: line.json.id, text: 'e se for negativo?', line: 1 })
    expect((await call(`/api/tasks/A/1/comments/${file.json.id}`, { method: 'DELETE' })).status).toBe(200)

    const { json } = await call('/api/tasks/A/1')
    expect(json.comments.map((comment: ReviewComment) => comment.text)).toEqual(['e se for negativo?', 'por que tirar?'])
    expect((await inbox()).tasks.find(task => task.sessionId === 'A' && task.taskId === 1)?.comments).toBe(2)
  })

  test('validação', async () => {
    expect((await post({ path: paths().a, text: '   ' })).status).toBe(400)
    expect((await post({ path: paths().a, text: 'x'.repeat(4001) })).status).toBe(400)
    expect((await post({ path: paths().a, text: 'ok', line: 0 })).status).toBe(400)
    expect((await post({ path: paths().a, text: 'ok', line: 1.5 })).status).toBe(400)
    expect((await post({ path: paths().a, text: 'ok', line: 2, side: 'meio' })).status).toBe(400)
    expect((await post({ path: '/etc/passwd', text: 'ok' })).status).toBe(404)
    expect((await post(['lista'])).status).toBe(400)
    expect((await call('/api/tasks/A/1/comments/nao-existe', { method: 'PATCH', body: { text: 'x' } })).status).toBe(404)
    expect((await call('/api/tasks/A/1/comments/nao-existe', { method: 'DELETE' })).status).toBe(404)
  })

  test('escritas simultâneas não se perdem (trava por tarefa)', async () => {
    await Promise.all(Array.from({ length: 12 }, (_, index) => post({ path: paths().a, line: index + 1, text: `c${index}` })))
    const { json } = await call('/api/tasks/A/1')
    expect(json.comments).toHaveLength(12)
  })
})

describe('envio', () => {
  test('grava a caixa de saída com o texto do contrato e limpa os comentários', async () => {
    await call('/api/tasks/A/1/comments', { method: 'POST', body: { path: paths().a, line: 1, text: 'e se for zero?' } })
    await call('/api/tasks/A/1/comments', { method: 'POST', body: { path: paths().added, text: 'faltou teste' } })
    const detail = await call('/api/tasks/A/1')

    const sent = await call('/api/tasks/A/1/send', { method: 'POST' })
    expect(sent.status).toBe(200)
    const outbox = join(fixtures(state.home).sessionDir('A'), 'outbox')
    const message = JSON.parse(await readFile(join(outbox, `${sent.json.messageId}.json`), 'utf8'))
    const review = JSON.parse(await readFile(join(fixtures(state.home).sessionDir('A'), 'reviews', '1.json'), 'utf8'))
    const expected = formatCommentsMessage({ project: 'api', branch: 'main', taskId: 1, files: review.files }, detail.json.comments)
    expect(message).toEqual({ id: sent.json.messageId, taskId: 1, text: expected, createdAt: NOW })
    expect(message.text).toContain('Comentários da revisão (api · main · tarefa 1):')

    const after = await call('/api/tasks/A/1')
    expect(after.json.comments).toEqual([])
    expect(after.json.undelivered).toBe(1)
    expect((await call('/api/tasks/A/1/send', { method: 'POST' })).status).toBe(400)

    await writeText(join(outbox, `${sent.json.messageId}.ack`), String(NOW))
    expect((await inbox()).tasks.find(task => task.sessionId === 'A' && task.taskId === 1)?.undelivered).toBe(0)
  })

  test('a mensagem identifica a tarefa da worktree: branch, título, PR e pasta', async () => {
    await fixtures(state.home).review('A', 3, [entry(paths().c, { displayPath: 'src/c.ts' })], {
      group: {
        root: '/repo/.worktrees/vyr-82',
        project: 'vyora',
        branch: 'feat/vyr-82-agenda',
        worktree: '/repo/.worktrees/vyr-82',
        title: 'VYR-82 · Agenda da oferta (PR #58)',
        link: 'https://github.com/o/r/pull/58',
      },
    })
    await call('/api/tasks/A/3/comments', { method: 'POST', body: { path: paths().c, text: 'faltou teste' } })

    const sent = await call('/api/tasks/A/3/send', { method: 'POST' })
    const outbox = join(fixtures(state.home).sessionDir('A'), 'outbox')
    const message = JSON.parse(await readFile(join(outbox, `${sent.json.messageId}.json`), 'utf8'))
    expect(message.taskId).toBe(3)
    expect(message.text).toBe(
      [
        'Comentários da revisão (vyora · feat/vyr-82-agenda · tarefa 3):',
        'Título: VYR-82 · Agenda da oferta (PR #58)',
        'PR: https://github.com/o/r/pull/58',
        'Worktree: /repo/.worktrees/vyr-82',
        '- `src/c.ts`: faltou teste',
      ].join('\n'),
    )
  })

  test('409 para sessão encerrada e 400 sem comentários', async () => {
    await call('/api/tasks/B/1/comments', { method: 'POST', body: { path: paths().c, text: 'copiar' } })
    expect(await call('/api/tasks/B/1/send', { method: 'POST' })).toEqual({ status: 409, json: { error: 'session-ended' } })
    expect((await call('/api/tasks/C/1/send', { method: 'POST' })).status).toBe(400)
    expect(await listTree(join(fixtures(state.home).sessionDir('B'), 'outbox'))).toEqual([])
  })

  test('escrita atômica não deixa arquivos temporários', async () => {
    await call('/api/tasks/A/1/comments', { method: 'POST', body: { path: paths().a, text: 'um' } })
    await call('/api/tasks/A/1/reviewed', { method: 'PUT', body: { path: paths().a, reviewed: true } })
    await call('/api/tasks/A/1/send', { method: 'POST' })
    await call('/api/tasks/B/1/discard', { method: 'POST' })
    const files = await listTree(state.home)
    expect(files.filter(file => file.includes('.tmp-'))).toEqual([])
    expect(files.some(file => file.endsWith('1.state.json'))).toBe(true)
  })
})

describe('descartar', () => {
  test('só para sessão encerrada; tira a tarefa da caixa de entrada', async () => {
    expect(await call('/api/tasks/A/1/discard', { method: 'POST' })).toEqual({ status: 409, json: { error: 'session-alive' } })
    expect((await call('/api/tasks/B/1/discard', { method: 'POST' })).status).toBe(200)
    expect(keys((await inbox()).tasks)).toEqual(['A/1:pending', 'C/1:pending', 'A/2:concluded'])
  })
})

describe('abrir janela', () => {
  test('foca a janela existente e registra a navegação', async () => {
    hyprClients.json = JSON.stringify([
      { address: '0x1', class: 'Spotify', title: 'Spotify' },
      { address: '0xabc', class: 'chrome-127.0.0.1__-Default', title: 'Revisões' },
    ])
    expect((await call('/api/window/open', { method: 'POST', body: { session: 'C', task: 1 } })).status).toBe(200)
    expect(state.runs).toContainEqual(['hyprctl', 'dispatch', 'focuswindow', 'address:0xabc'])
    expect(state.launches).toEqual([])
    const { navigate } = await inbox()
    expect(navigate).toMatchObject({ sessionId: 'C', taskId: 1 })
    expect(navigate?.nonce).toBeTypeOf('string')
  })

  test('sem hyprctl, lança o webapp com token, sessão e tarefa no fragmento', async () => {
    hyprClients.isMissing = true
    await call('/api/window/open', { method: 'POST', body: { session: 'A', task: '2' } })
    expect(state.launches).toEqual([
      ['omarchy-launch-webapp', `http://127.0.0.1:${app().port}/#token=${app().token}&session=A&task=2`],
    ])
  })

  test('corpo vazio abre sem navegação; valores inválidos dão 400', async () => {
    expect((await call('/api/window/open', { method: 'POST' })).status).toBe(200)
    expect((await inbox()).navigate).toBeUndefined()
    expect((await call('/api/window/open', { method: 'POST', body: { session: '../x', task: 1 } })).status).toBe(400)
    expect((await call('/api/window/open', { method: 'POST', body: { session: 'A', task: -1 } })).status).toBe(400)
  })
})
