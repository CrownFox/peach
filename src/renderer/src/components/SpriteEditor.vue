<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  addAnimation,
  animationById,
  createSpriteAnimation,
  duplicateAnimation,
  duplicateFrame,
  fitKey,
  frameSource,
  moveFrame,
  nextAnimationName,
  pendingFit,
  removeAnimation,
  removeFrame,
  reorderList,
  replaceAnimation,
  resizeCanvas,
  setFrameEvent,
  startingAnimation,
  type FitChoice,
  type FrameSource
} from '@shared/sprites'
import { advancePlayback, type SpritePlayback } from '@shared/spritePlay'
import type { SpriteAnimation, SpriteAsset, SpritePicture } from '@shared/types'
import { useContextMenu } from '@/contextMenu'
import { fileUrl } from '@/thumbs'
import { useProjectStore } from '@/stores/project'
import { useSessionStore } from '@/stores/session'
import Modal from './Modal.vue'
import SpriteFitDialog from './SpriteFitDialog.vue'
import SpriteFrameView from './SpriteFrameView.vue'

const props = defineProps<{ spriteId: string; active: boolean }>()
const project = useProjectStore()
const session = useSessionStore()

const sprite = computed(() => {
  const item = project.asset(props.spriteId)
  return item?.type === 'sprite' ? item : null
})
const chosenId = ref<string | null>(null)
const animation = computed(() => (sprite.value ? startingAnimation(sprite.value, chosenId.value) : null))
const frameId = ref<string | null>(null)
const frameIndex = computed(() => animation.value?.frames.findIndex((frame) => frame.id === frameId.value) ?? -1)
const zoom = ref<'fit' | number>('fit')
const playing = ref(true)
const playback = ref<SpritePlayback>({ frame: 0, time: 0, playing: true, finished: false })
const deleting = ref<SpriteAnimation | null>(null)
const renaming = ref<string | null>(null)
const dragFrame = ref<string | null>(null)
const dropTarget = ref<string | null>(null)
const moving = shallowRef<{
  fromId: string
  frameId: string
  toId: string
  picture: SpritePicture
  source: FrameSource
  canvas: { width: number; height: number }
  size: { width: number; height: number }
} | null>(null)

const scale = computed(() => {
  if (zoom.value !== 'fit') return zoom.value
  const current = animation.value
  if (!current || !(current.width > 0) || !(current.height > 0)) return 1
  const fit = Math.min(520 / current.width, 340 / current.height)
  return fit >= 1 ? Math.min(8, Math.floor(fit)) : fit
})
const shownIndex = computed(() => {
  const count = animation.value?.frames.length ?? 0
  if (count === 0) return 0
  if (!playing.value) return frameIndex.value >= 0 ? frameIndex.value : Math.min(count - 1, playback.value.frame)
  return Math.min(count - 1, playback.value.frame)
})

function restart(): void {
  playback.value = { frame: 0, time: 0, playing: true, finished: false }
}

function select(id: string): void {
  chosenId.value = id
  frameId.value = null
  playing.value = true
  restart()
}

watch(
  () => session.spriteAnimation,
  (next) => {
    if (!next || next.spriteId !== props.spriteId) return
    select(next.animationId)
    session.spriteAnimation = null
  },
  { immediate: true }
)

let request = 0
let last = 0

function tick(now: number): void {
  const elapsed = last > 0 ? Math.min(250, now - last) : 0
  last = now
  if (animation.value && playing.value) playback.value = advancePlayback(animation.value, playback.value, elapsed)
  request = requestAnimationFrame(tick)
}

function stopClock(): void {
  cancelAnimationFrame(request)
  request = 0
  last = 0
}

watch(
  () => props.active && playing.value,
  (run) => {
    stopClock()
    if (run) request = requestAnimationFrame(tick)
  },
  { immediate: true }
)
onBeforeUnmount(stopClock)

function togglePlay(): void {
  if (playing.value && !playback.value.finished) {
    frameId.value = animation.value?.frames[shownIndex.value]?.id ?? null
    playing.value = false
    return
  }
  const from = playback.value.finished || frameIndex.value < 0 ? 0 : frameIndex.value
  playback.value = { frame: from, time: 0, playing: true, finished: false }
  playing.value = true
}

function patch(recipe: (current: SpriteAsset) => SpriteAsset): void {
  project.patchSprite(props.spriteId, recipe)
}

function patchAnimation(recipe: (current: SpriteAnimation) => SpriteAnimation): void {
  const id = animation.value?.id
  if (!id) return
  patch((current) => {
    const found = animationById(current, id)
    return found ? replaceAnimation(current, recipe(found)) : current
  })
}

const { position: menuAt, open: openMenu, close: closeMenu } = useContextMenu(() => props.active)

/** Selects the right-clicked animation, which the menu's actions then work on. */
function onAnimationContext(id: string, event: MouseEvent): void {
  if (event.target instanceof HTMLInputElement) return
  if (animation.value?.id !== id) select(id)
  openMenu(event, 150)
}

function fromMenu(action: () => void): void {
  closeMenu()
  action()
}

const { position: frameMenuAt, open: openFrameMenu, close: closeFrameMenu } = useContextMenu(() => props.active)
const menuFrameId = ref<string | null>(null)
const menuFrame = computed(() => animation.value?.frames.find((frame) => frame.id === menuFrameId.value) ?? null)

/** Selects the right-clicked frame and leaves the preview playing or paused as it was. */
function onFrameContext(id: string, event: MouseEvent): void {
  frameId.value = id
  menuFrameId.value = id
  openFrameMenu(event, 170)
}

function fromFrameMenu(action: (id: string) => void): void {
  const id = menuFrame.value?.id
  closeFrameMenu()
  if (id) action(id)
}

const eventDraft = ref<{ frameId: string; name: string; editing: boolean } | null>(null)
const eventInput = ref<HTMLInputElement | null>(null)

async function editEvent(id: string): Promise<void> {
  const current = animation.value?.frames.find((frame) => frame.id === id)?.event ?? ''
  eventDraft.value = { frameId: id, name: current, editing: current !== '' }
  await nextTick()
  eventInput.value?.focus()
  eventInput.value?.select()
}

function saveEvent(): void {
  const draft = eventDraft.value
  eventDraft.value = null
  if (draft) patchAnimation((item) => setFrameEvent(item, draft.frameId, draft.name))
}

function deleteEvent(id: string): void {
  patchAnimation((item) => setFrameEvent(item, id, ''))
}

function newAnimation(): void {
  const current = sprite.value
  if (!current) return
  const created = createSpriteAnimation(nextAnimationName(current.animations.map((item) => item.name)))
  patch((item) => addAnimation(item, created))
  select(created.id)
}

function copyAnimation(): void {
  const current = sprite.value
  const source = animation.value
  if (!current || !source) return
  const result = duplicateAnimation(current, source.id)
  if (!result) return
  patch(() => result.sprite)
  select(result.id)
}

function confirmDelete(): void {
  const target = deleting.value
  deleting.value = null
  if (!target) return
  patch((current) => removeAnimation(current, target.id))
  chosenId.value = null
  frameId.value = null
  restart()
}

function setDefault(): void {
  const id = animation.value?.id
  if (id) patch((current) => ({ ...current, defaultAnimationId: id }))
}

function rename(id: string, event: Event): void {
  if (renaming.value !== id) return
  renaming.value = null
  const name = (event.target as HTMLInputElement).value.trim()
  const current = sprite.value
  if (!current || !name) return
  if (current.animations.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
    session.fail('That animation name is already used in this sprite.')
    return
  }
  patch((item) => {
    const found = animationById(item, id)
    return found ? replaceAnimation(item, { ...found, name }) : item
  })
}

function focusInput(element: unknown): void {
  if (element instanceof HTMLInputElement && document.activeElement !== element) {
    element.focus()
    element.select()
  }
}

/** Reads a number input, putting the stored value back when the entry is unusable. */
function entered(event: Event, fallback: number, minimum: number, maximum: number, whole = true): number {
  const input = event.target as HTMLInputElement
  const value = input.value.trim() === '' ? Number.NaN : Number(input.value)
  const next = Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, whole ? Math.round(value) : value)) : fallback
  input.value = String(next)
  return next
}

function setSize(key: 'width' | 'height', event: Event): void {
  const current = animation.value
  if (!current) return
  const value = entered(event, current[key], 1, 4096)
  patchAnimation((item) => resizeCanvas(item, key === 'width' ? value : item.width, key === 'height' ? value : item.height))
}

function setOrigin(key: 'originX' | 'originY', event: Event): void {
  const current = animation.value
  if (!current) return
  const value = entered(event, current[key], -8192, 8192)
  patchAnimation((item) => ({ ...item, [key]: value }))
}

function setFps(event: Event): void {
  const current = animation.value
  if (!current) return
  const value = entered(event, current.fps, 0.1, 120, false)
  patchAnimation((item) => ({ ...item, fps: value }))
}

function setLoop(event: Event): void {
  const loop = (event.target as HTMLInputElement).checked
  patchAnimation((item) => ({ ...item, loop }))
  restart()
}

const draftOrigin = ref<{ x: number; y: number } | null>(null)
const origin = computed(() => draftOrigin.value ?? { x: animation.value?.originX ?? 0, y: animation.value?.originY ?? 0 })

function dragOrigin(event: PointerEvent): void {
  const current = animation.value
  if (event.button !== 0 || !current) return
  event.preventDefault()
  const start = { x: event.clientX, y: event.clientY, originX: current.originX, originY: current.originY, scale: scale.value }
  const move = (next: PointerEvent): void => {
    draftOrigin.value = {
      x: Math.round(start.originX + (next.clientX - start.x) / start.scale),
      y: Math.round(start.originY + (next.clientY - start.y) / start.scale)
    }
  }
  const up = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    const next = draftOrigin.value
    draftOrigin.value = null
    if (next) patchAnimation((item) => ({ ...item, originX: next.x, originY: next.y }))
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

function thumbScale(current: SpriteAnimation): number {
  if (!(current.width > 0) || !(current.height > 0)) return 1
  const fit = Math.min(72 / current.width, 72 / current.height)
  return fit >= 1 ? Math.floor(fit) : fit
}

function pickFrame(id: string, event: Event): void {
  frameId.value = id
  playing.value = false
  ;(event.currentTarget as HTMLElement).focus()
}

function copyFrame(id: string): void {
  patchAnimation((item) => duplicateFrame(item, id))
}

function deleteFrame(id: string | null = frameId.value): void {
  const current = animation.value
  const index = current?.frames.findIndex((frame) => frame.id === id) ?? -1
  if (!current || !id || index < 0) return
  const next = current.frames[index + 1] ?? current.frames[index - 1]
  patch((item) => removeFrame(item, current.id, id))
  if (frameId.value === id) frameId.value = next?.id ?? null
  playback.value = { ...playback.value, frame: Math.min(playback.value.frame, Math.max(0, current.frames.length - 2)) }
}

function startDrag(id: string, event: DragEvent): void {
  dragFrame.value = id
  event.dataTransfer?.setData('text/plain', id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function endDrag(): void {
  dragFrame.value = null
  dropTarget.value = null
}

function over(target: string, event: DragEvent): void {
  if (!dragFrame.value) return
  event.preventDefault()
  dropTarget.value = target
}

function dropOnFrame(targetId: string): void {
  const id = dragFrame.value
  endDrag()
  if (!id || id === targetId) return
  patchAnimation((item) => ({
    ...item,
    frames: reorderList(
      item.frames,
      item.frames.findIndex((frame) => frame.id === id),
      item.frames.findIndex((frame) => frame.id === targetId)
    )
  }))
}

function dropOnAnimation(toId: string): void {
  const id = dragFrame.value
  endDrag()
  const current = sprite.value
  const from = animation.value
  if (!id || !current || !from || from.id === toId) return
  const to = animationById(current, toId)
  const frame = from.frames.find((item) => item.id === id)
  const picture = current.pictures.find((item) => item.id === frame?.pictureId)
  if (!to || !frame || !picture) return
  const source = frameSource(frame)
  const pending = pendingFit(to, [source], {})
  if (pending) {
    moving.value = {
      fromId: from.id,
      frameId: id,
      toId,
      picture,
      source,
      canvas: { width: pending.canvasWidth, height: pending.canvasHeight },
      size: { width: pending.width, height: pending.height }
    }
    return
  }
  patch((item) => moveFrame(item, from.id, id, toId))
  frameId.value = null
}

function finishMove(choice: FitChoice): void {
  const move = moving.value
  moving.value = null
  if (!move) return
  patch((item) => moveFrame(item, move.fromId, move.frameId, move.toId, { [fitKey(move.size.width, move.size.height)]: choice }))
  frameId.value = null
}

async function importPictures(kind: 'animations' | 'frames'): Promise<void> {
  const animationId = animation.value?.id
  const pictures = await window.peach.chooseSpriteImages()
  if (pictures.length === 0) return
  if (kind === 'frames' && animationId) session.spriteImport = { kind, spriteId: props.spriteId, animationId, pictures }
  else session.spriteImport = { kind: 'animations', spriteId: props.spriteId, pictures }
}
</script>

<template>
  <div v-if="sprite" class="sprite-editor">
    <aside class="sprite-animations">
      <div class="pane-label">Animations</div>
      <!-- The playing preview re-renders this component every frame, which would overwrite typed text.
           v-memo re-renders each block with inputs only when what it shows changes. -->
      <div v-memo="[sprite, animation?.id, renaming, dropTarget]" class="sprite-animation-list">
        <div
          v-for="item in sprite.animations"
          :key="item.id"
          class="sprite-animation"
          :class="{ active: animation?.id === item.id, 'is-drop': dropTarget === `animation:${item.id}` }"
          @click="animation?.id !== item.id && select(item.id)"
          @dblclick="renaming = item.id"
          @contextmenu.prevent="onAnimationContext(item.id, $event)"
          @dragover="over(`animation:${item.id}`, $event)"
          @dragleave="dropTarget = null"
          @drop.prevent="dropOnAnimation(item.id)"
        >
          <input
            v-if="renaming === item.id"
            :ref="focusInput"
            :value="item.name"
            @keydown.enter.prevent="rename(item.id, $event)"
            @keydown.esc.stop="renaming = null"
            @blur="rename(item.id, $event)"
          />
          <span v-else class="sprite-animation-name">{{ item.name }}</span>
          <span v-if="sprite.defaultAnimationId === item.id" class="entry-mark">DEFAULT</span>
        </div>
      </div>
      <div class="sprite-actions">
        <button class="btn" type="button" @click="newAnimation">New</button>
        <button class="btn" type="button" @click="importPictures('animations')">Import…</button>
      </div>
    </aside>

    <section v-if="animation" class="sprite-main">
      <div class="sprite-toolbar">
        <button class="btn" type="button" :disabled="animation.frames.length === 0" @click="togglePlay">
          {{ playing && !playback.finished ? 'Pause' : 'Play' }}
        </button>
        <span class="sprite-count">{{ animation.frames.length ? `Frame ${shownIndex + 1} of ${animation.frames.length}` : 'No frames' }}</span>
        <span class="spacer"></span>
        <label v-memo="[zoom]" class="sprite-zoom">
          Zoom
          <select :value="String(zoom)" @change="zoom = ($event.target as HTMLSelectElement).value === 'fit' ? 'fit' : Number(($event.target as HTMLSelectElement).value)">
            <option value="fit">Fit</option>
            <option v-for="value in [1, 2, 4, 8, 16]" :key="value" :value="String(value)">{{ value }}×</option>
          </select>
        </label>
      </div>
      <div class="sprite-stage">
        <div v-if="animation.width > 0" class="sprite-preview checker" :style="{ width: `${animation.width * scale}px`, height: `${animation.height * scale}px` }">
          <SpriteFrameView :sprite="sprite" :animation="animation" :index="shownIndex" :scale="scale" />
          <div
            class="sprite-origin"
            title="Origin. Drag to move it."
            :style="{ left: `${origin.x * scale}px`, top: `${origin.y * scale}px` }"
            @pointerdown="dragOrigin"
          ></div>
        </div>
        <p v-else class="tree-hint">Import a picture to give this animation its first frame.</p>
      </div>
      <div v-memo="[animation, origin.x, origin.y]" class="sprite-settings">
        <label class="field"><span class="field-label">Width</span><input type="number" min="1" step="1" :disabled="!animation.width" :value="animation.width" @change="setSize('width', $event)" /></label>
        <label class="field"><span class="field-label">Height</span><input type="number" min="1" step="1" :disabled="!animation.height" :value="animation.height" @change="setSize('height', $event)" /></label>
        <label class="field"><span class="field-label">Origin X</span><input type="number" step="1" :value="origin.x" @change="setOrigin('originX', $event)" /></label>
        <label class="field"><span class="field-label">Origin Y</span><input type="number" step="1" :value="origin.y" @change="setOrigin('originY', $event)" /></label>
        <label class="field"><span class="field-label">Frames per second</span><input type="number" min="0.1" max="120" step="any" :value="animation.fps" @change="setFps" /></label>
        <label class="check"><input type="checkbox" :checked="animation.loop" @change="setLoop" /> Loop</label>
      </div>
      <div class="sprite-timeline-bar">
        <button class="btn" type="button" @click="importPictures('frames')">Import frames…</button>
        <span class="sprite-count">Drag to reorder, or onto an animation to move. Right-click for more.</span>
      </div>
      <div class="sprite-timeline">
        <button
          v-for="(frame, index) in animation.frames"
          :key="frame.id"
          type="button"
          class="sprite-timeline-frame"
          :class="{ selected: frameId === frame.id, current: shownIndex === index, 'is-drop': dropTarget === `frame:${frame.id}` }"
          draggable="true"
          :title="frame.event ? `Event: ${frame.event}` : undefined"
          @click="pickFrame(frame.id, $event)"
          @contextmenu.prevent="onFrameContext(frame.id, $event)"
          @keydown.delete.stop.prevent="deleteFrame()"
          @dragstart="startDrag(frame.id, $event)"
          @dragover="over(`frame:${frame.id}`, $event)"
          @dragleave="dropTarget = null"
          @drop.prevent="dropOnFrame(frame.id)"
          @dragend="endDrag"
        >
          <span class="sprite-timeline-picture checker">
            <SpriteFrameView :sprite="sprite" :animation="animation" :index="index" :scale="thumbScale(animation)" />
          </span>
          <span>{{ index + 1 }}</span>
          <span v-if="frame.event" class="sprite-frame-event" aria-label="Has an event">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9 1 3 9h4l-1 6 7-9H9z" /></svg>
          </span>
        </button>
      </div>
    </section>
    <section v-else class="sprite-main sprite-empty">
      <p class="tree-hint">This sprite has no animations yet.</p>
      <div class="sprite-actions">
        <button class="btn primary" type="button" @click="importPictures('animations')">Import pictures…</button>
        <button class="btn" type="button" @click="newAnimation">New empty animation</button>
      </div>
    </section>

    <div v-if="menuAt && animation" class="context-menu" :style="{ left: `${menuAt.x}px`, top: `${menuAt.y}px` }" @contextmenu.prevent>
      <button type="button" @click="fromMenu(() => (renaming = animation?.id ?? null))">Rename</button>
      <button type="button" @click="fromMenu(copyAnimation)">Duplicate</button>
      <button type="button" :disabled="sprite.defaultAnimationId === animation.id" @click="fromMenu(setDefault)">Set default</button>
      <div class="menu-sep"></div>
      <button type="button" @click="fromMenu(() => (deleting = animation))">Delete</button>
    </div>

    <div v-if="frameMenuAt && menuFrame" class="context-menu" :style="{ left: `${frameMenuAt.x}px`, top: `${frameMenuAt.y}px` }" @contextmenu.prevent>
      <button v-if="!menuFrame.event" type="button" @click="fromFrameMenu(editEvent)">Add Event</button>
      <template v-else>
        <button type="button" @click="fromFrameMenu(editEvent)">Edit Event</button>
        <button type="button" @click="fromFrameMenu(deleteEvent)">Delete Event</button>
      </template>
      <div class="menu-sep"></div>
      <button type="button" @click="fromFrameMenu(copyFrame)">Duplicate Frame</button>
      <button type="button" @click="fromFrameMenu(deleteFrame)">Delete Frame</button>
    </div>

    <Modal
      v-if="eventDraft"
      :title="eventDraft.editing ? 'Edit Event' : 'Add Event'"
      :confirm-label="eventDraft.editing ? 'Save' : 'Add'"
      @keydown.esc="eventDraft = null"
      @cancel="eventDraft = null"
      @confirm="saveEvent"
    >
      <label class="field">
        <span class="field-label">Event name</span>
        <input ref="eventInput" v-model="eventDraft.name" type="text" spellcheck="false" data-field-commit="local" />
      </label>
      <p class="tree-hint">Scripts receive this name in onFrameEvent when play reaches the frame.</p>
    </Modal>

    <Modal v-if="deleting" title="Delete animation" confirm-label="Delete" danger @cancel="deleting = null" @confirm="confirmDelete">
      <p>Delete {{ deleting.name }} and its frames? Pictures used only by these frames are deleted too.</p>
    </Modal>
    <SpriteFitDialog
      v-if="moving"
      :url="fileUrl(moving.picture.file)"
      :picture="moving.picture"
      :source="moving.source"
      :canvas="moving.canvas"
      @choose="finishMove"
      @cancel="moving = null"
    />
  </div>
</template>
