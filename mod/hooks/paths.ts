const LOCKFILES = new Set([
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'composer.lock',
  'poetry.lock',
  'Pipfile.lock',
  'uv.lock',
  'Gemfile.lock',
  'Cargo.lock',
  'go.sum',
])

export const normalizePath = (path: string, cwd: string): string => {
  const absolute = path.startsWith('/') ? path : `${cwd.replace(/\/+$/, '')}/${path}`
  const parts: string[] = []
  for (const part of absolute.split('/')) {
    if (part === '' || part === '.') {
      continue
    }
    if (part === '..') {
      parts.pop()
      continue
    }
    parts.push(part)
  }

  return `/${parts.join('/')}`
}

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export const dirName = (path: string): string => path.slice(0, path.lastIndexOf('/')) || '/'

export const isWithin = (path: string, root: string): boolean => path === root || path.startsWith(`${root}/`)

export const isExcluded = (path: string, home: string): boolean => {
  if (path.startsWith('/tmp/') || path.startsWith('/var/tmp/')) {
    return true
  }
  if (home !== '' && path.startsWith(`${home.replace(/\/+$/, '')}/.claude/`)) {
    return true
  }
  if (path.includes('/.ai-plans/')) {
    return true
  }

  return LOCKFILES.has(baseName(path))
}

export const displayPath = (path: string, cwd: string, home: string): string => {
  const root = cwd.replace(/\/+$/, '')
  if (root !== '' && path.startsWith(`${root}/`)) {
    return path.slice(root.length + 1)
  }
  const house = home.replace(/\/+$/, '')
  if (house !== '' && path.startsWith(`${house}/`)) {
    return `~${path.slice(house.length)}`
  }

  return path
}

export const snapshotName = (path: string): string => {
  let hash = 0x811c9dc5
  for (let i = 0; i < path.length; i++) {
    hash ^= path.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  const safe = baseName(path).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60)

  return `${hash.toString(16).padStart(8, '0')}-${safe}.txt`
}
