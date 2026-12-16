import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { startServer } from './index.ts'
import { createStore, languageFor, mapLimit, normalizeText, parseReview, parseState, writeFileAtomic } from './store.ts'
import { NOW, entry, fixtures, makeHome, removeHome } from './testkit.ts'

const state = { home: '' }

beforeEach(async () => {
  state.home = await makeHome()
})

afterEach(async () => {
  await removeHome(state.home)
})

describe('normalizeText', () => {
  test('ignora CRLF e uma única quebra de linha final', () => {
    expect(normalizeText('a\r\nb\r\n')).toBe(normalizeText('a\nb'))
    expect(normalizeText('a\n\n')).not.toBe(normalizeText('a'))
  })
})

describe('isUnchanged', () => {
  test('compara snapshot e arquivo atual; novo, apagado e origem sem baseline', async () => {
    const f = fixtures(state.home)
    await f.session('S')
    const store = createStore({ home: state.home, now: () => NOW, cacheMs: 0 })
    const same = await f.source('same.ts', 'x\ny')
    const sameSnapshot = await f.snapshot('S', 'same', 'x\r\ny\r\n')
    const emptyNew = await f.source('empty.ts', '')
    const deleted = await f.snapshot('S', 'deleted', 'conteúdo\n')

    expect(await store.isUnchanged('S', entry(same, { origin: 'tool', snapshot: sameSnapshot }))).toBe(true)
    expect(await store.isUnchanged('S', entry(same, { origin: 'new' }))).toBe(false)
    expect(await store.isUnchanged('S', entry(emptyNew, { origin: 'new' }))).toBe(true)
    expect(await store.isUnchanged('S', entry('/nao/existe.ts', { origin: 'missing' }))).toBe(true)
    expect(await store.isUnchanged('S', entry('/r/x.ts', { origin: 'tool', snapshot: deleted, isDeleted: true }))).toBe(false)
    expect(await store.isUnchanged('S', entry(same, { origin: 'git-head', snapshot: '/etc/hostname' }))).toBe(false)
  })
})

describe('leitura tolerante', () => {
  test('revisão inválida vira null; entradas inválidas e repetidas são descartadas', () => {
    expect(parseReview(null, 'S', 1)).toBeNull()
    expect(parseReview({ files: [] }, 'S', 1)).toBeNull()
    const review = parseReview(
      {
        taskId: 99,
        closedAt: NOW,
        files: [entry('/r/a.ts'), entry('/r/a.ts', { order: 5 }), { path: 'relativo.ts', origin: 'new' }, { path: '/r/b.ts', origin: '???' }],
      },
      'S',
      1,
    )
    expect(review).toMatchObject({ taskId: 1, sessionId: 'S', artifactUrl: '' })
    expect(review?.files.map(file => file.path)).toEqual(['/r/a.ts'])
  })

  test('grupo da revisão: lido de forma tolerante, link só http(s)', () => {
    const files = [entry('/r/a.ts')]
    expect(parseReview({ closedAt: NOW, files }, 'S', 1)).not.toHaveProperty('group')
    expect(parseReview({ closedAt: NOW, files, group: 'x' }, 'S', 1)).not.toHaveProperty('group')
    expect(
      parseReview(
        { closedAt: NOW, files, group: { root: '/wt/a', project: 'vyora', branch: 'feat', worktree: '/wt/a', title: '  VYR-82  ', link: 'https://github.com/o/r/pull/58' } },
        'S',
        1,
      )?.group,
    ).toEqual({ root: '/wt/a', project: 'vyora', branch: 'feat', worktree: '/wt/a', title: 'VYR-82', link: 'https://github.com/o/r/pull/58' })
    expect(
      parseReview({ closedAt: NOW, files, group: { root: 1, project: '', title: ' ', link: 'javascript:alert(1)' } }, 'S', 1)?.group,
    ).toEqual({ root: null, project: null, branch: null, worktree: null })
  })

  test('estado inválido vira estado vazio; só true conta como revisado', () => {
    expect(parseState('lixo')).toEqual({ reviewed: {}, comments: [] })
    expect(parseState({ reviewed: { a: true, b: false }, comments: [{ id: 1 }], discarded: 'sim' })).toEqual({
      reviewed: { a: true },
      comments: [],
    })
  })
})

describe('writeFileAtomic', () => {
  test('grava pelo rename e não deixa temporários', async () => {
    const file = join(state.home, 'deep', 'dir', 'x.json')
    await Promise.all(Array.from({ length: 10 }, (_, index) => writeFileAtomic(file, `{"n":${index}}`)))
    expect(JSON.parse(await readFile(file, 'utf8'))).toHaveProperty('n')
    expect(await readdir(join(state.home, 'deep', 'dir'))).toEqual(['x.json'])
  })
})

describe('mapLimit', () => {
  test('mantém a ordem e respeita o limite de concorrência', async () => {
    const running = { now: 0, max: 0 }
    const result = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async value => {
      running.now++
      running.max = Math.max(running.max, running.now)
      await new Promise(done => setTimeout(done, 5))
      running.now--

      return value * 2
    })
    expect(result).toEqual([2, 4, 6, 8, 10, 12, 14])
    expect(running.max).toBe(3)
  })
})

describe('languageFor', () => {
  test('mapeia extensões para as linguagens do Monaco', () => {
    expect(languageFor('/a/b.tsx')).toBe('typescript')
    expect(languageFor('/a/b.mjs')).toBe('javascript')
    expect(languageFor('/a/README.md')).toBe('markdown')
    expect(languageFor('/a/ci.yml')).toBe('yaml')
    expect(languageFor('/a/run.sh')).toBe('shell')
    expect(languageFor('/a/Dockerfile')).toBe('dockerfile')
    expect(languageFor('/a/schema.prisma')).toBe('plaintext')
    expect(languageFor('/a/.env')).toBe('plaintext')
    expect(languageFor('/a/Makefile')).toBe('plaintext')
  })
})

describe('porta', () => {
  test('ocupada, tenta as próximas', async () => {
    const blocker = createServer()
    await new Promise<void>(done => blocker.listen(0, '127.0.0.1', done))
    const busy = (blocker.address() as AddressInfo).port
    await fixtures(state.home).session('S')
    const app = await startServer({ home: state.home, port: busy, spawner: async () => '', distDir: state.home })
    try {
      expect(app.port).toBeGreaterThan(busy)
      expect(app.port).toBeLessThanOrEqual(busy + 20)
      expect(JSON.parse(await readFile(join(state.home, 'server.json'), 'utf8')).port).toBe(app.port)
    } finally {
      await app.close()
      await new Promise(done => blocker.close(done))
    }
  })
})
