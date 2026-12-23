<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { clipRange, type FitChoice } from '@shared/sprites'
import Modal from './Modal.vue'

/** Asks what to do with a frame that is wider or taller than the canvas. */
const props = defineProps<{
  url: string
  picture: { width: number; height: number }
  source: { x: number; y: number; width: number; height: number }
  canvas: { width: number; height: number }
}>()
const emit = defineEmits<{ choose: [choice: FitChoice]; cancel: [] }>()

const mode = ref<FitChoice['mode']>('resize')
const clip = ref({ x: 0, y: 0 })
const range = computed(() => clipRange(props.canvas, props.source))
const kept = computed(() => ({
  width: Math.min(props.canvas.width, props.source.width),
  height: Math.min(props.canvas.height, props.source.height)
}))
const grown = computed(() => ({
  width: Math.max(props.canvas.width, props.source.width),
  height: Math.max(props.canvas.height, props.source.height)
}))
const scale = computed(() => {
  const fit = Math.min(360 / props.source.width, 320 / props.source.height)
  return fit >= 1 ? Math.min(8, Math.floor(fit)) : fit
})

watch(
  () => [props.url, props.source.x, props.source.y, props.source.width, props.source.height, props.canvas.width, props.canvas.height],
  () => {
    mode.value = 'resize'
    clip.value = { x: Math.floor(range.value.x / 2), y: Math.floor(range.value.y / 2) }
  },
  { immediate: true }
)

const viewStyle = computed(() => ({
  width: `${props.source.width * scale.value}px`,
  height: `${props.source.height * scale.value}px`,
  backgroundImage: `url("${props.url}")`,
  backgroundSize: `${props.picture.width * scale.value}px ${props.picture.height * scale.value}px`,
  backgroundPosition: `${-props.source.x * scale.value}px ${-props.source.y * scale.value}px`
}))
const windowStyle = computed(() => ({
  left: `${clip.value.x * scale.value}px`,
  top: `${clip.value.y * scale.value}px`,
  width: `${kept.value.width * scale.value}px`,
  height: `${kept.value.height * scale.value}px`
}))

function place(x: number, y: number): void {
  clip.value = {
    x: Math.min(range.value.x, Math.max(0, Math.round(x))),
    y: Math.min(range.value.y, Math.max(0, Math.round(y)))
  }
}

function drag(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  const from = { x: event.clientX, y: event.clientY, ...{ left: clip.value.x, top: clip.value.y } }
  const move = (next: PointerEvent): void => {
    place(from.left + (next.clientX - from.x) / scale.value, from.top + (next.clientY - from.y) / scale.value)
  }
  const up = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function slide(axis: 'x' | 'y', event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  place(axis === 'x' ? value : clip.value.x, axis === 'y' ? value : clip.value.y)
}

function confirm(): void {
  emit('choose', mode.value === 'resize' ? { mode: 'resize' } : { mode: 'clip', ...clip.value })
}
</script>

<template>
  <Modal title="Frame is bigger than the canvas" confirm-label="Continue" @cancel="emit('cancel')" @confirm="confirm">
    <p>This frame is {{ source.width }} × {{ source.height }}. The animation canvas is {{ canvas.width }} × {{ canvas.height }}.</p>
    <div class="segmented">
      <button type="button" :class="{ active: mode === 'resize' }" @click="mode = 'resize'">Resize the canvas</button>
      <button type="button" :class="{ active: mode === 'clip' }" @click="mode = 'clip'">Clip the new frame</button>
    </div>
    <p v-if="mode === 'resize'">The canvas grows to {{ grown.width }} × {{ grown.height }}. Existing frames stay centered.</p>
    <p v-else>Drag the window to choose the part to keep.</p>
    <div class="sprite-clip">
      <div class="sprite-clip-view checker" :style="viewStyle">
        <div v-if="mode === 'clip'" class="sprite-clip-window" :style="windowStyle" @pointerdown="drag"></div>
      </div>
    </div>
    <template v-if="mode === 'clip'">
      <label v-if="range.x > 0" class="field">
        <span class="field-label">Across</span>
        <input type="range" min="0" step="1" :max="range.x" :value="clip.x" @input="slide('x', $event)" />
      </label>
      <label v-if="range.y > 0" class="field">
        <span class="field-label">Down</span>
        <input type="range" min="0" step="1" :max="range.y" :value="clip.y" @input="slide('y', $event)" />
      </label>
    </template>
  </Modal>
</template>
