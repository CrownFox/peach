import { onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { registerDismiss } from '@/shortcuts'

/**
 * Open state for a right-click menu drawn with the `.context-menu` class.
 * The menu closes on a press outside it, on Escape and other app shortcuts, and when the editor is hidden.
 */
export function useContextMenu(isActive: () => boolean) {
  const position = shallowRef<{ x: number; y: number } | null>(null)

  /** Opens at the pointer, held far enough from the right and bottom edges to fit `height` pixels. */
  function open(event: MouseEvent, height: number, width = 200): void {
    position.value = {
      x: Math.min(event.clientX, window.innerWidth - width),
      y: Math.min(event.clientY, window.innerHeight - height)
    }
  }

  function close(): void {
    position.value = null
  }

  function outside(event: PointerEvent): void {
    if (!(event.target as HTMLElement).closest('.context-menu')) close()
  }

  const stopDismiss = registerDismiss(close)
  watch(isActive, (active) => {
    if (!active) close()
  })
  onMounted(() => window.addEventListener('pointerdown', outside))
  onBeforeUnmount(() => {
    window.removeEventListener('pointerdown', outside)
    stopDismiss()
  })

  return { position, open, close }
}
