export type StripCell = {
  key: string
  state: 'reviewed' | 'pending' | 'unchanged'
  isImportant: boolean
  isCurrent: boolean
  label: string
}

const cellTone = {
  reviewed: 'bg-accent',
  pending: 'bg-sunken ring-1 ring-inset ring-ink-3/50',
  unchanged: 'border border-dashed border-ink-3/60',
}

export const FileStrip = ({ cells, onSelect }: { cells: StripCell[]; onSelect: (key: string) => void }) => (
  <div className="flex flex-wrap items-end gap-[3px]" aria-hidden="true">
    {cells.map(cell => (
      <button
        key={cell.key}
        type="button"
        tabIndex={-1}
        title={cell.label}
        onClick={() => onSelect(cell.key)}
        className={[
          'w-[10px] rounded-[2px] transition-[height] duration-150 hover:brightness-110 motion-reduce:transition-none',
          cell.isImportant ? 'h-[22px]' : 'h-[14px]',
          cellTone[cell.state],
          cell.isCurrent ? 'outline outline-2 outline-offset-2 outline-accent' : '',
        ].join(' ')}
      />
    ))}
  </div>
)

const MAX_CELLS = 24

export const CountStrip = ({ reviewed, total }: { reviewed: number; total: number }) => {
  if (total <= 0) {
    return null
  }
  if (total > MAX_CELLS) {
    return (
      <span className="block h-[7px] w-20 overflow-hidden rounded-[2px] bg-sunken ring-1 ring-inset ring-ink-3/40" aria-hidden="true">
        <span className="block h-full bg-accent" style={{ width: `${Math.round((reviewed / total) * 100)}%` }} />
      </span>
    )
  }

  return (
    <span className="flex items-center gap-[2px]" aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={`h-[9px] w-[5px] rounded-[1.5px] ${index < reviewed ? 'bg-accent' : 'bg-sunken ring-1 ring-inset ring-ink-3/40'}`}
        />
      ))}
    </span>
  )
}
