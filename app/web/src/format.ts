const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })
const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' })

const startOfDay = (value: number) => {
  const date = new Date(value)
  date.setHours(0, 0, 0, 0)

  return date.getTime()
}

export const formatClock = (value: number) => time.format(value)

export const formatWhen = (value: number, now = Date.now()) => {
  const days = Math.round((startOfDay(now) - startOfDay(value)) / 86_400_000)
  const prefix = days === 0 ? 'hoje' : days === 1 ? 'ontem' : day.format(value)

  return `${prefix} às ${time.format(value)}`
}

export const splitPath = (path: string) => {
  const cut = path.lastIndexOf('/')

  return cut === -1 ? { dir: '', name: path } : { dir: path.slice(0, cut + 1), name: path.slice(cut + 1) }
}

export const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
