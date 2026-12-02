const SKIPPED_TYPES = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'radio', 'range', 'reset', 'submit'])

let commitRejected = false
let deliverChange = true
let swallowClick = false

function isField(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  if (target instanceof HTMLTextAreaElement) return !target.closest('.monaco-editor, .script-editor')
  if (!(target instanceof HTMLInputElement)) return false
  if (SKIPPED_TYPES.has(target.type)) return false
  return !target.closest('.monaco-editor, .script-editor, .page-input')
}

function isSingleLine(target: EventTarget | null): target is HTMLInputElement {
  return target instanceof HTMLInputElement && isField(target) && target.dataset.fieldCommit !== 'local'
}

function remembers(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  return isField(target) && target.dataset.fieldCommit !== 'local'
}

export function rejectFieldCommit(): void {
  commitRejected = true
}

function revert(field: HTMLInputElement | HTMLTextAreaElement): void {
  const saved = field.dataset.savedValue
  if (saved === undefined || field.value === saved) return
  field.value = saved
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

function onFocusIn(event: FocusEvent): void {
  deliverChange = true
  if (!remembers(event.target)) return
  event.target.dataset.savedValue = event.target.value
}

function onChange(event: Event): void {
  if (deliverChange || !isField(event.target)) return
  deliverChange = true
  event.stopPropagation()
}

function publish(field: HTMLInputElement | HTMLTextAreaElement): boolean {
  commitRejected = false
  deliverChange = true
  field.dispatchEvent(new Event('change', { bubbles: true }))
  if (commitRejected) return false
  deliverChange = false
  field.dataset.savedValue = field.value
  return true
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key !== 'Enter' && event.key !== 'Escape' && event.key !== 'Tab') return
  const field = event.target
  if (!isField(field) || field.dataset.fieldCommit === 'local') return
  if (event.key === 'Enter' && !isSingleLine(field)) return
  if (event.key === 'Escape') {
    if (!remembers(field)) return
    event.preventDefault()
    revert(field)
    field.blur()
    return
  }
  if (event.key === 'Tab') {
    if (!isSingleLine(field) || field.value === field.dataset.savedValue) return
    if (publish(field)) return
    event.preventDefault()
    event.stopPropagation()
    return
  }
  event.preventDefault()
  if (!publish(field)) return
  field.blur()
}

function onPointerDown(event: PointerEvent): void {
  const field = document.activeElement
  if (!isField(field)) return
  const target = event.target
  if (target instanceof Node && (field === target || field.contains(target))) return
  if (target instanceof HTMLLabelElement && target.control === field) return
  if (field.dataset.fieldCommit === 'local') {
    field.blur()
    return
  }
  if (field.value === field.dataset.savedValue || publish(field)) return
  event.preventDefault()
  event.stopPropagation()
  swallowClick = true
  setTimeout(() => {
    swallowClick = false
  }, 0)
}

function onClick(event: MouseEvent): void {
  if (!swallowClick) return
  swallowClick = false
  event.preventDefault()
  event.stopPropagation()
}

export function installFieldCommit(): void {
  window.addEventListener('focusin', onFocusIn)
  window.addEventListener('change', onChange, true)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('click', onClick, true)
}
