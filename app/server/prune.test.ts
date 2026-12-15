import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import { pruneSessions } from './prune.ts'
import { createStore } from './store.ts'
import { DAY, NOW, entry, fixtures, makeHome, removeHome, writeText } from './testkit.ts'

const state = { home: '' }

beforeEach(async () => {
  state.home = await makeHome()
})

afterEach(async () => {
  await removeHome(state.home)
})

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

describe('limpeza de sessões', () => {
  test('apaga só sessões encerradas há mais de 7 dias sem tarefa pendente', async () => {
    const f = fixtures(state.home)
    const changed = await f.source('a.ts', 'novo\n')
    const old = { heartbeatAt: NOW - 8 * DAY, endedAt: NOW - 8 * DAY }

    await f.session('velha-concluida', old)
    await f.review('velha-concluida', 1, [entry(changed)])
    await f.state('velha-concluida', 1, { reviewed: { [changed]: true }, comments: [] })

    await f.session('velha-sem-tarefa', old)

    await f.session('velha-pendente', old)
    await f.review('velha-pendente', 1, [entry(changed)])

    await f.session('velha-descartada', old)
    await f.review('velha-descartada', 1, [entry(changed)])
    await f.state('velha-descartada', 1, { reviewed: {}, comments: [], discarded: true })

    await f.session('velha-por-batimento', { heartbeatAt: NOW - 8 * DAY })

    await f.session('velha-json-quebrado', old)
    await writeText(join(f.sessionDir('velha-json-quebrado'), 'reviews', '1.json'), '{"taskId":')

    await f.session('recente', { heartbeatAt: NOW - 2 * DAY, endedAt: NOW - 2 * DAY })
    await f.session('viva')

    const store = createStore({ home: state.home, now: () => NOW, cacheMs: 0 })
    const removed = await pruneSessions(store)

    expect(removed.sort()).toEqual(['velha-concluida', 'velha-descartada', 'velha-por-batimento', 'velha-sem-tarefa'])
    for (const id of ['velha-pendente', 'velha-json-quebrado', 'recente', 'viva']) {
      expect(await exists(f.sessionDir(id))).toBe(true)
    }
    for (const id of removed) {
      expect(await exists(f.sessionDir(id))).toBe(false)
    }
    expect(await exists(changed)).toBe(true)
  })
})
