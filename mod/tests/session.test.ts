import { describe, expect, test } from 'claude-code/testing'

import type { SessionInfo } from '../types'
import { CWD, DATA, SESSION_DIR, endSession, peek, snapshot, startSession, world } from './world'
import type { World } from './world'

const withPeek = { plugins: [peek] }

const sessionOf = (w: World) => JSON.parse(w.disk.get(`${SESSION_DIR}/session.json`) ?? 'null') as SessionInfo | null

const outbox = (id: string, text: string) => ({
  [`${SESSION_DIR}/outbox/${id}.json`]: JSON.stringify({ id, taskId: 1, text, createdAt: 1 }),
})

describe('sessão', () => {
  test('grava projeto, branch e worktree ao iniciar', withPeek, async ($, on) => {
    const w = world(on, { repos: [{ toplevel: CWD, commonDir: '/home/u/main/.git', branch: 'feat-limite' }] })

    await startSession($)

    expect(sessionOf(w)).toEqual({
      sessionId: 'sess',
      cwd: CWD,
      project: 'main',
      branch: 'feat-limite',
      worktree: CWD,
      startedAt: 1_000,
      heartbeatAt: 1_000,
    })
  })

  test('fora de git usa o nome da pasta e nenhum branch', withPeek, async ($, on) => {
    const w = world(on)

    await startSession($)

    expect(sessionOf(w)).toMatchObject({ project: 'proj', branch: null, worktree: null })
  })

  test('batimento a cada 30 s e fim ao encerrar', withPeek, async ($, on) => {
    const w = world(on)

    await startSession($)
    await w.clock.advance(30_000)
    expect(sessionOf(w)?.heartbeatAt).toBe(31_000)

    await endSession($)
    expect(sessionOf(w)).toMatchObject({ endedAt: 31_000, startedAt: 1_000 })
  })

  test('segue o id novo da sessão quando ele muda sem um novo início', withPeek, async ($, on) => {
    const w = world(on, { files: { [`${DATA}/sessions/nova/outbox/m1.json`]: JSON.stringify({ id: 'm1', taskId: 1, text: 'oi', createdAt: 1 }) } })

    await startSession($)
    w.sessionId = 'nova'
    await w.clock.advance(1_000)
    await w.clock.advance(30_000)

    const nova = JSON.parse(w.disk.get(`${DATA}/sessions/nova/session.json`) ?? 'null') as SessionInfo | null
    expect(nova).toMatchObject({ sessionId: 'nova', heartbeatAt: 31_000 })
    expect(sessionOf(w)?.heartbeatAt).toBe(1_000)
    expect(w.prompts).toEqual([{ text: 'oi', asUser: true }])
  })

  test('/clear limpa só a tarefa aberta, sem encerrar a sessão', withPeek, async ($, on) => {
    const w = world(on)

    await startSession($)
    await endSession($, 'clear')

    expect(sessionOf(w)?.endedAt).toBeUndefined()
    expect((await snapshot($)).open).toEqual({ id: 2, files: {} })
  })
})

describe('entrega dos comentários', () => {
  test('entrega como mensagem do analista, grava .ack e não repete', withPeek, async ($, on) => {
    const w = world(on, { files: outbox('m1', 'Comentários da revisão (proj · tarefa 1):\n- `a.ts`: renomear') })

    await startSession($)
    await w.clock.advance(1_000)
    await w.clock.advance(1_000)

    expect(w.prompts).toEqual([{ text: 'Comentários da revisão (proj · tarefa 1):\n- `a.ts`: renomear', asUser: true }])
    expect(w.disk.has(`${SESSION_DIR}/outbox/m1.ack`)).toBe(true)
    expect((await snapshot($)).delivered).toEqual(['m1'])
  })

  test('mensagem já confirmada ou inválida não é entregue', withPeek, async ($, on) => {
    const w = world(on, {
      files: {
        ...outbox('m1', 'antiga'),
        [`${SESSION_DIR}/outbox/m1.ack`]: '1',
        [`${SESSION_DIR}/outbox/m2.json`]: '{ quebrado',
      },
    })

    await startSession($)
    await w.clock.advance(1_000)

    expect(w.prompts).toEqual([])
  })

  test('status line atualiza a cada 5 s a partir do servidor', withPeek, async ($, on) => {
    const w = world(on, {
      inbox: [
        { sessionId: 'sess', status: 'pending', reviewed: 1, total: 3 },
        { sessionId: 'sess', status: 'pending', reviewed: 0, total: 2 },
      ],
    })

    await startSession($)
    await w.clock.advance(5_000)

    expect(w.status[w.status.length - 1]).toBe('2 revisões pendentes · /revisar')
  })
})
