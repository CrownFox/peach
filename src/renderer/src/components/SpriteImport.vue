<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { createId } from '@shared/ids'
import {
  animationById,
  createSpriteAnimation,
  emptyCells,
  fitKey,
  insertFrames,
  pendingFit,
  sheetCells,
  sheetGroups,
  type FitChoice,
  type FitChoices,
  type FrameSource,
  type SheetGrouping
} from '@shared/sprites'
import { useProjectStore } from '@/stores/project'
import { useSessionStore } from '@/stores/session'
import Modal from './Modal.vue'
import SpriteFitDialog from './SpriteFitDialog.vue'

type Picture = { id: string; path: string; name: string; url: string; width: number; height: number; image: HTMLImageElement }
type Question = {
  picture: Picture
  source: FrameSource
  canvas: { width: number; height: number }
  answer: (choice: FitChoice | null) => void
}

const project = useProjectStore()
const session = useSessionStore()

const request = computed(() => session.spriteImport)
const pictures = shallowRef<Picture[]>([])
const mode = ref<'frame' | 'sheet'>('frame')
const cellWidth = ref(32)
const cellHeight = ref(32)
const grouping = ref<SheetGrouping>('one')
const leftOut = ref(new Set<number>())
const question = shallowRef<Question | null>(null)

const single = computed(() => (pictures.value.length === 1 ? pictures.value[0]! : null))
const sheet = computed(() => (mode.value === 'sheet' ? single.value : null))
const cells = computed(() => (sheet.value ? sheetCells(sheet.value.width, sheet.value.height, cellWidth.value, cellHeight.value) : []))
const kept = computed(() => cells.value.length - leftOut.value.size)
const makesAnimations = computed(() => request.value?.kind !== 'frames')
const scale = computed(() => {
  const picture = sheet.value
  if (!picture) return 1
  const fit = Math.min(640 / picture.width, 320 / picture.height)
  return fit >= 1 ? Math.min(6, Math.floor(fit)) : fit
})
const title = computed(() => {
  if (request.value?.kind === 'frames') return 'Import frames'
  if (request.value?.kind === 'animations') return 'Import as a new animation'
  return 'Import sprite'
})

function load(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image.naturalWidth > 0 ? image : null)
    image.onerror = () => resolve(null)
    image.src = url
  })
}

function close(): void {
  question.value?.answer(null)
  question.value = null
  session.spriteImport = null
  pictures.value = []
}

watch(request, async (next) => {
  pictures.value = []
  if (!next) return
  const images = await Promise.all(next.pictures.map((picture) => load(picture.url)))
  if (session.spriteImport !== next) return
  const broken = next.pictures.find((_picture, index) => !images[index])
  if (broken) {
    session.fail(`${broken.name} could not be read as a picture.`)
    close()
    return
  }
  mode.value = 'frame'
  grouping.value = 'one'
  pictures.value = next.pictures.map((picture, index) => {
    const image = images[index]!
    return { ...picture, id: createId(), image, width: image.naturalWidth, height: image.naturalHeight }
  })
  const first = pictures.value[0]
  if (first) {
    const strip = first.width > first.height && first.width % first.height === 0
    cellWidth.value = strip ? first.height : Math.min(32, first.width)
    cellHeight.value = strip ? first.height : Math.min(32, first.height)
  }
})

/** Fully transparent cells start left out. */
watch([sheet, cells], ([picture, list]) => {
  if (!picture || list.length === 0) {
    leftOut.value = new Set()
    return
  }
  const view = document.createElement('canvas')
  view.width = picture.width
  view.height = picture.height
  const context = view.getContext('2d')
  if (!context) return
  context.drawImage(picture.image, 0, 0)
  leftOut.value = new Set(emptyCells(context.getImageData(0, 0, picture.width, picture.height).data, picture.width, list))
})

function setCell(axis: 'width' | 'height', event: Event): void {
  const input = event.target as HTMLInputElement
  const target = axis === 'width' ? cellWidth : cellHeight
  const value = Math.floor(Number(input.value))
  if (Number.isInteger(value) && value >= 1) target.value = value
  input.value = String(target.value)
}

function toggle(index: number): void {
  const next = new Set(leftOut.value)
  if (!next.delete(index)) next.add(index)
  leftOut.value = next
}

function groupsToImport(): FrameSource[][] {
  const picture = sheet.value
  if (picture) {
    const rows = makesAnimations.value ? grouping.value : 'one'
    return sheetGroups(cells.value, leftOut.value, rows).map((group) =>
      group.map((cell) => ({ pictureId: picture.id, x: cell.x, y: cell.y, width: cell.width, height: cell.height }))
    )
  }
  const frames = pictures.value.map((item) => ({ pictureId: item.id, x: 0, y: 0, width: item.width, height: item.height }))
  return frames.length > 0 ? [frames] : []
}

function ask(source: FrameSource, canvas: { width: number; height: number }): Promise<FitChoice | null> {
  const picture = pictures.value.find((item) => item.id === source.pictureId)!
  return new Promise((resolve) => {
    question.value = {
      picture,
      source,
      canvas,
      answer: (choice) => {
        question.value = null
        resolve(choice)
      }
    }
  })
}

/** Asks about each size that is too big for its canvas. Null when the player cancels. */
async function choicesFor(groups: FrameSource[][]): Promise<FitChoices | null> {
  const current = request.value
  if (!current) return null
  const choices: FitChoices = {}
  for (const group of groups) {
    let animation = createSpriteAnimation('')
    if (current.kind === 'frames') {
      const sprite = project.asset(current.spriteId)
      const found = sprite?.type === 'sprite' ? animationById(sprite, current.animationId) : null
      if (!found) return null
      animation = found
    }
    for (;;) {
      const pending = pendingFit(animation, group, choices)
      if (!pending) break
      const source = group[pending.index]!
      const choice = await ask(source, { width: pending.canvasWidth, height: pending.canvasHeight })
      if (!choice) return null
      choices[fitKey(pending.width, pending.height)] = choice
    }
    insertFrames(animation, group, choices)
  }
  return choices
}

async function confirm(): Promise<void> {
  const current = request.value
  if (!current || pictures.value.length === 0) return
  const groups = groupsToImport()
  if (groups.length === 0) {
    session.fail('Keep at least one cell to import.')
    return
  }
  const choices = await choicesFor(groups)
  if (!choices) {
    close()
    return
  }
  const used = new Set(groups.flat().map((source) => source.pictureId))
  const chosen = pictures.value.filter((picture) => used.has(picture.id))
  const stem = (current.pictures[0]?.name ?? 'Sprite').replace(/\.[^.]*$/, '')
  const target =
    current.kind === 'tree'
      ? { kind: 'tree' as const, folder: current.folder, name: stem }
      : current.kind === 'animations'
        ? { kind: 'animations' as const, spriteId: current.spriteId }
        : { kind: 'frames' as const, spriteId: current.spriteId, animationId: current.animationId }
  close()
  await project.importSprite({
    target,
    pictures: chosen.map(({ id, path, width, height }) => ({ id, path, width, height })),
    groups,
    choices
  })
}
</script>

<template>
  <div v-if="request && pictures.length > 0" class="modal-backdrop" @pointerdown.self="close">
    <form v-show="!question" class="modal wide" @submit.prevent="confirm">
      <h2>{{ title }}</h2>
      <template v-if="single">
        <div class="segmented">
          <button type="button" :class="{ active: mode === 'frame' }" @click="mode = 'frame'">Frame</button>
          <button type="button" :class="{ active: mode === 'sheet' }" @click="mode = 'sheet'">Sprite sheet</button>
        </div>
        <p v-if="mode === 'frame'">{{ single.name }} becomes one frame, {{ single.width }} × {{ single.height }}.</p>
      </template>
      <p v-else>{{ pictures.length }} pictures become frames in file name order.</p>
      <template v-if="sheet">
        <div class="grid-2 sprite-import-row">
          <label class="field"><span class="field-label">Cell width</span><input type="number" min="1" step="1" :value="cellWidth" @change="setCell('width', $event)" /></label>
          <label class="field"><span class="field-label">Cell height</span><input type="number" min="1" step="1" :value="cellHeight" @change="setCell('height', $event)" /></label>
        </div>
        <div class="sprite-sheet-scroll">
          <div class="sprite-sheet checker" :style="{ width: `${sheet.width * scale}px`, height: `${sheet.height * scale}px` }">
            <img :src="sheet.url" alt="" draggable="false" />
            <button
              v-for="(cell, index) in cells"
              :key="index"
              type="button"
              class="sprite-cell"
              :class="{ out: leftOut.has(index) }"
              :title="leftOut.has(index) ? 'Left out. Click to keep.' : 'Click to leave out.'"
              :style="{ left: `${cell.x * scale}px`, top: `${cell.y * scale}px`, width: `${cell.width * scale}px`, height: `${cell.height * scale}px` }"
              @click="toggle(index)"
            ></button>
          </div>
        </div>
        <p v-if="cells.length === 0">Choose a cell size that fits the picture and gives at most 4096 cells.</p>
        <p v-else>{{ kept }} of {{ cells.length }} cells, read left to right, then top to bottom.</p>
        <div v-if="makesAnimations" class="segmented">
          <button type="button" :class="{ active: grouping === 'one' }" @click="grouping = 'one'">One animation</button>
          <button type="button" :class="{ active: grouping === 'rows' }" @click="grouping = 'rows'">One animation per row</button>
        </div>
      </template>
      <footer>
        <button class="btn quiet" type="button" @click="close">Cancel</button>
        <button class="btn primary" type="submit" :disabled="!!sheet && kept <= 0">Import</button>
      </footer>
    </form>
    <SpriteFitDialog
      v-if="question"
      :url="question.picture.url"
      :picture="question.picture"
      :source="question.source"
      :canvas="question.canvas"
      @choose="question.answer($event)"
      @cancel="question.answer(null)"
    />
  </div>
</template>
