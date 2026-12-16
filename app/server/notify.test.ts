import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { STARTUP_GRACE_MS, createNotifier } from './notify.ts'
import { MINUTE, NOW, entry, fixtures, makeHome, removeHome, writeText } from './testkit.ts'

const state = { home: '' }

beforeEach(async () => {
  state.home = await makeHome()
})

afterEach(async () => {
  await removeHome(state.home)
})

const setup = (stdout = '') => {
  const spawned: string[][] = []
  const opened: string[] = []
  const notifier = createNotifier({
    home: state.home,
    now: () => NOW,
    everyMs: 60 * MINUTE,
    spawner: async (command, args) => {
      spawned.push([command, ...args])

      return stdout
    },
    open: async (sessionId, taskId) => {
      opened.push(`${sessionId}/${taskId}`)
    },
  })

  return { notifier, spawned, opened }
}

const flush = () => new Promise(done => setImmediate(done))

describe('notificações', () => {
  test('revisões antigas presentes na subida ficam em silêncio; as recentes e as novas notificam uma vez', async () => {
    const f = fixtures(state.home)
    await f.session('S', { project: 'api', branch: 'feat-limite' })
    await f.review('S', 1, [entry('/r/a.ts')], { closedAt: NOW - STARTUP_GRACE_MS - 1 })
    await f.review('S', 2, [entry('/r/a.ts'), entry('/r/b.ts')], { closedAt: NOW - 30_000 })
    await writeText(join(f.sessionDir('S'), 'reviews', '2.state.json'), '{}')

    const { notifier, spawned } = setup()
    await notifier.start()
    notifier.stop()
    expect(spawned).toEqual([
      [
        'notify-send',
        '--app-name=Revisar',
        '--action=default=Abrir',
        '--wait',
        '--expire-time=15000',
        'Revisão pronta',
        'api · feat-limite · tarefa 2 (2 arquivos)\nClique para abrir ou use /revisar',
      ],
    ])

    await f.review('S', 3, [entry('/r/c.ts')], { closedAt: NOW })
    await notifier.scan()
    await notifier.scan()
    expect(spawned).toHaveLength(2)
    expect(spawned[1]?.at(-1)).toBe('api · feat-limite · tarefa 3 (1 arquivo)\nClique para abrir ou use /revisar')
  })

  test('as tarefas de um mesmo fechamento saem numa notificação só, que abre a primeira', async () => {
    const f = fixtures(state.home)
    await f.session('S', { project: 'vyora', branch: 'main' })
    const { notifier, spawned, opened } = setup('default\n')
    await notifier.start()
    notifier.stop()
    const close = { closedAt: NOW, artifactUrl: 'https://claude.ai/artifact/lote' }
    const group = (branch: string) => ({ root: `/v/${branch}`, project: 'vyora', branch, worktree: `/v/${branch}` })
    await f.review('S', 8, [entry('/v/b/x.ts')], { ...close, group: group('b') })
    await f.review('S', 7, [entry('/v/a/x.ts'), entry('/v/a/y.ts')], { ...close, group: group('a') })
    await f.review('S', 9, [entry('/v/c/x.ts')], { closedAt: NOW, group: { ...group('c'), title: 'VYR-90 · Outra' } })
    await notifier.scan()
    await flush()
    expect(spawned.map(args => args.slice(-2))).toEqual([
      ['Revisões prontas', 'vyora · 2 tarefas (3 arquivos)\nClique para abrir ou use /revisar'],
      ['Revisão pronta', 'vyora · VYR-90 · Outra (1 arquivo)\nClique para abrir ou use /revisar'],
    ])
    expect(opened).toEqual(['S/7', 'S/9'])
  })

  test('JSON pela metade espera a próxima volta', async () => {
    const f = fixtures(state.home)
    await f.session('S')
    const { notifier, spawned } = setup()
    await notifier.start()
    notifier.stop()
    await writeText(join(f.sessionDir('S'), 'reviews', '4.json'), '{"taskId": 4, "fil')
    await notifier.scan()
    expect(spawned).toEqual([])
    await f.review('S', 4, [entry('/r/a.ts')], { closedAt: NOW })
    await notifier.scan()
    expect(spawned).toHaveLength(1)
  })

  test('clique em "Abrir" abre a janela na tarefa', async () => {
    const f = fixtures(state.home)
    await f.session('S')
    const { notifier, opened } = setup('default\n')
    await notifier.start()
    notifier.stop()
    await f.review('S', 5, [entry('/r/a.ts')], { closedAt: NOW })
    await notifier.scan()
    await flush()
    expect(opened).toEqual(['S/5'])
  })

  test('notificação fechada sem clique não abre nada', async () => {
    const f = fixtures(state.home)
    await f.session('S')
    const { notifier, opened, spawned } = setup('')
    await notifier.start()
    notifier.stop()
    await f.review('S', 6, [entry('/r/a.ts')], { closedAt: NOW })
    await notifier.scan()
    await flush()
    expect(spawned).toHaveLength(1)
    expect(opened).toEqual([])
  })
})
