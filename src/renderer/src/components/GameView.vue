<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { buildScene, fitFrame } from '@shared/scene'
import { isTypingTarget, keyAction } from '@shared/keys'
import type { ControlValue } from '@shared/paint'
import { DEFAULT_MENU_HEIGHT, DEFAULT_MENU_WIDTH } from '@shared/types'
import { usePlayStore } from '@/stores/play'
import { useProjectStore } from '@/stores/project'
import SceneView from './SceneView.vue'

const project = useProjectStore()
const play = usePlayStore()
const viewportEl = ref<HTMLElement | null>(null)
const box = ref({ width: 0, height: 0 })
let observer: ResizeObserver | null = null

const menu = computed(() => {
  const asset = project.asset(play.currentId)
  return asset?.type === 'menu' ? asset : null
})
const nodes = computed(() => {
  if (!menu.value) return []
  const fitted = fitFrame(box.value.width, box.value.height, menu.value.width, menu.value.height)
  const displayScale = menu.value.width > 0 ? fitted.width / menu.value.width : 1
  return buildScene(menu.value, project.assets, { pressedId: play.pressedId, overrides: play.overrides, pages: play.pages, displayScale, added: play.added, placeholders: false })
})
const modalViews = computed(() =>
  play.modals.flatMap((modal) => {
    const asset = project.asset(modal.menuId)
    if (asset?.type !== 'menu') return []
    const fitted = fitFrame(box.value.width, box.value.height, asset.width, asset.height)
    const displayScale = asset.width > 0 ? fitted.width / asset.width : 1
    return [{
      style: { width: `${fitted.width}px`, height: `${fitted.height}px` },
      nodes: buildScene(asset, project.assets, { pressedId: play.pressedId, overrides: modal.overrides, pages: play.pages, displayScale, added: modal.added, placeholders: false })
    }]
  })
)
const stageStyle = computed(() => {
  const fitted = fitFrame(
    box.value.width,
    box.value.height,
    menu.value?.width ?? DEFAULT_MENU_WIDTH,
    menu.value?.height ?? DEFAULT_MENU_HEIGHT
  )
  return { width: `${fitted.width}px`, height: `${fitted.height}px` }
})

function measure(): void {
  if (!viewportEl.value) return
  box.value = { width: viewportEl.value.clientWidth, height: viewportEl.value.clientHeight }
}

function publishScale(): void {
  const modal = play.modals.at(-1)
  const asset = modal ? project.asset(modal.menuId) : menu.value
  if (!asset || asset.type !== 'menu' || asset.width <= 0) {
    play.setDisplayScale(1)
    return
  }
  const fitted = fitFrame(box.value.width, box.value.height, asset.width, asset.height)
  play.setDisplayScale(fitted.width > 0 ? fitted.width / asset.width : 1)
}

function activate(id: string): void {
  play.activate(id)
}

function onControl(id: string, value: ControlValue, inputKey?: string): void {
  if (inputKey) play.setPageInput(id, inputKey, String(value))
  else play.setControl(id, value)
}

function viewportPoint(event: PointerEvent): { x: number; y: number } | null {
  const el = viewportEl.value
  if (!el || project.workspace.activeTab !== 'game') return null
  const bounds = el.getBoundingClientRect()
  const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
  const inside = point.x >= 0 && point.y >= 0 && point.x <= el.clientWidth && point.y <= el.clientHeight
  return inside ? point : null
}

function trackPointer(event: PointerEvent): void {
  const el = viewportEl.value
  if (!el) return
  play.setPointer(viewportPoint(event), { width: el.clientWidth, height: el.clientHeight })
}

function press(id: string): void {
  play.pressedId = id
  const release = (): void => {
    play.pressedId = null
    window.removeEventListener('pointerup', release)
  }
  window.addEventListener('pointerup', release)
}

function onKey(event: KeyboardEvent): void {
  if (project.workspace.activeTab !== 'game' || !play.running) return
  play.unlockAudio()
  const typing = isTypingTarget(event.target)
  play.setTyping(typing)
  const action = keyAction(event.type, event.repeat, event.code, false)
  if (!action) return
  const handled = play.pressKey(action.code, action.edge, action.fire && !typing)
  if (!typing && handled) event.preventDefault()
}

let clock = 0
let clockAt = 0

function onFrame(now: number): void {
  clock = requestAnimationFrame(onFrame)
  if (project.workspace.activeTab !== 'game' || !play.running) {
    clockAt = now
    return
  }
  play.setTyping(isTypingTarget(document.activeElement))
  publishScale()
  if (clockAt > 0) play.tick(now - clockAt)
  clockAt = now
}

watch(
  () => project.workspace.activeTab,
  (tab) => play.syncFocus(tab === 'game'),
  { immediate: true }
)

onMounted(() => {
  measure()
  observer = new ResizeObserver(() => measure())
  if (viewportEl.value) observer.observe(viewportEl.value)
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKey)
  window.addEventListener('pointermove', trackPointer)
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  clock = requestAnimationFrame(onFrame)
})
function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return
  if (play.running) play.unlockAudio()
  trackPointer(event)
  if (play.running && viewportPoint(event)) play.pointerDown()
}
function onPointerUp(event: PointerEvent): void {
  if (event.button !== 0) return
  trackPointer(event)
  if (project.workspace.activeTab === 'game' && play.running) play.pointerUp()
}
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('keyup', onKey)
  window.removeEventListener('pointermove', trackPointer)
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('pointerup', onPointerUp)
  cancelAnimationFrame(clock)
})
</script>

<template>
  <div ref="viewportEl" class="viewport">
    <template v-if="menu">
      <div class="play-stage" :style="stageStyle">
        <SceneView :nodes="nodes" :interactive="play.running && play.modals.length === 0" @press="press" @activate="activate" @value="onControl" />
      </div>
      <div v-for="(modal, index) in modalViews" :key="index" class="modal-layer">
        <div class="modal-stage" :style="modal.style">
          <SceneView :nodes="modal.nodes" :interactive="play.running && index === modalViews.length - 1" @press="press" @activate="activate" @value="onControl" />
        </div>
      </div>
      <div v-if="play.paused" class="play-paused">Paused</div>
    </template>
    <div v-else class="empty-play">
      <div>
        <strong>{{ play.started ? 'No menu is open.' : 'Game is stopped.' }}</strong>
        <p>{{ play.started ? 'Choose a menu in the inspector, or set an entry point from the project tree.' : 'Press Start in the inspector to play the entry menu.' }}</p>
      </div>
    </div>
  </div>
</template>
