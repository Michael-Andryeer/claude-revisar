import { isSessionAlive } from '../shared/contracts.ts'
import type { Store } from './store.ts'

export const PRUNE_AFTER_MS = 7 * 24 * 60 * 60 * 1000
export const PRUNE_EVERY_MS = 6 * 60 * 60 * 1000

export const pruneSessions = async (store: Store): Promise<string[]> => {
  const at = store.now()
  const { sessions, records, withInvalidReviews } = await store.collectFresh()
  const hasPending = new Set(
    records
      .filter(record => record.status === 'pending' && record.state.discarded !== true)
      .map(record => record.session.sessionId),
  )
  const removable = sessions.filter(
    session =>
      !isSessionAlive(session, at) &&
      at - (session.endedAt ?? session.heartbeatAt) > PRUNE_AFTER_MS &&
      !hasPending.has(session.sessionId) &&
      !withInvalidReviews.has(session.sessionId),
  )
  for (const session of removable) {
    await store.removeSession(session.sessionId)
  }

  return removable.map(session => session.sessionId)
}

export const schedulePrune = (store: Store, everyMs = PRUNE_EVERY_MS) => {
  const run = () => {
    pruneSessions(store)
      .then(removed => {
        if (removed.length > 0) {
          console.log(`revisar: ${removed.length} sessão(ões) antiga(s) removida(s)`)
        }
      })
      .catch(error => console.error(`revisar: limpeza falhou: ${String(error)}`))
  }
  run()
  const timer = setInterval(run, everyMs)
  timer.unref()

  return () => clearInterval(timer)
}
