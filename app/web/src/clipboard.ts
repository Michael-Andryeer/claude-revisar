const legacyCopy = (text: string) => {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  Object.assign(area.style, { position: 'fixed', top: '0', left: '0', opacity: '0' })
  document.body.append(area)
  area.select()
  const isCopied = document.execCommand('copy')
  area.remove()

  return isCopied
}

export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text)

    return true
  } catch {
    try {
      return legacyCopy(text)
    } catch {
      return false
    }
  }
}
