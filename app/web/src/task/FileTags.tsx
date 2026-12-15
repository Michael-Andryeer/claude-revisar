import type { TaskFile } from '../../../shared/contracts.ts'

export const fileTags = (file: Pick<TaskFile, 'origin' | 'isDeleted' | 'isUnchanged'>) =>
  [
    file.origin === 'new' && file.isDeleted !== true ? 'novo' : null,
    file.isDeleted === true ? 'apagado' : null,
    file.isUnchanged ? 'sem diferença final' : null,
  ].filter((tag): tag is string => tag !== null)

const tone: Record<string, string> = {
  novo: 'text-ok ring-ok/40',
  apagado: 'text-danger ring-danger/40',
  'sem diferença final': 'text-ink-3 ring-rule',
}

export const FileTags = ({ file }: { file: Pick<TaskFile, 'origin' | 'isDeleted' | 'isUnchanged'> }) => {
  const tags = fileTags(file)
  if (tags.length === 0) {
    return null
  }

  return (
    <span className="flex flex-wrap gap-1">
      {tags.map(tag => (
        <span key={tag} className={`rounded px-1.5 py-px font-mono text-2xs ring-1 ring-inset ${tone[tag] ?? ''}`}>
          {tag}
        </span>
      ))}
    </span>
  )
}
