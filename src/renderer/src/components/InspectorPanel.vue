<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BUILTIN_FONTS } from '@shared/fonts'
import { handleProblem } from '@shared/spawned'
import type { ComponentOverride } from '@shared/overrides'
import { assetLocation } from '@shared/paths'
import { compositeBlocked } from '@shared/composites'
import { applyIntrinsicSize, intrinsicSize } from '@shared/intrinsicSize'
import { startingAnimation } from '@shared/sprites'
import { fitTileSpan, imageForTileset, mapSize, mergeAt, pruneCells, tileGrid, tilemapCellSize, tilesetById } from '@shared/tiles'
import { scriptDocs } from '@shared/runtime'
import { isCanvas, type ButtonComponent, type MenuComponent } from '@shared/types'
import { frameLocksAxis, isFrame } from '@shared/frameLayout'
import { enclosingField, enclosingFrame, findComponent, handleTaken, type LayerPlace } from '@shared/zField'
import { rejectFieldCommit } from '@/fieldCommit'
import { fileUrl } from '@/thumbs'
import { usePlayStore } from '@/stores/play'
import { useProjectStore } from '@/stores/project'
import { useSessionStore } from '@/stores/session'
import { GAME_PROPERTIES_WINDOW, INPUT_STYLE_WINDOW } from '@shared/workspace'
import AssetSelect from './AssetSelect.vue'
import ComponentFields from './ComponentFields.vue'
import ScriptProperties from './ScriptProperties.vue'
import TilePicker from './TilePicker.vue'

const project = useProjectStore()
const session = useSessionStore()
const play = usePlayStore()

const menu = computed(() => {
  const tab = project.workspace.activeTab
  const prefix = tab.startsWith('menu:') ? 'menu:' : tab.startsWith('composite:') ? 'composite:' : tab.startsWith('scene:') ? 'scene:' : ''
  if (!prefix) return null
  const asset = project.asset(tab.slice(prefix.length))
  return asset && isCanvas(asset) ? asset : null
})
const selected = computed(() => (menu.value ? findComponent(menu.value.components, session.selectedComponentId ?? '') : null))
const zChild = computed(() => (menu.value && selected.value ? enclosingField(menu.value.components, selected.value.id) !== null : false))
const naturalSize = computed(() => (selected.value ? intrinsicSize(selected.value, project.assets) : null))
const sizedComponent = computed(
  () =>
    selected.value?.type === 'image' ||
    selected.value?.type === 'button' ||
    selected.value?.type === 'panel' ||
    selected.value?.type === 'composite' ||
    selected.value?.type === 'sprite' ||
    selected.value?.type === 'tile'
)
const selectedSprite = computed(() => {
  const component = selected.value
  if (component?.type !== 'sprite') return null
  const asset = project.asset(component.spriteId)
  return asset?.type === 'sprite' ? asset : null
})
const blockedComposites = computed(() => {
  if (!menu.value || selected.value?.type !== 'composite') return []
  const hostId = menu.value.type === 'composite' ? menu.value.id : null
  return project.assets.flatMap((asset) =>
    asset.type === 'composite' && compositeBlocked(project.assets, hostId, asset.id) ? [asset.id] : []
  )
})
const layerRows = computed(() => {
  const rows: { id: string; name: string; type: string; depth: number; fieldId: string | null }[] = []
  const visit = (components: readonly MenuComponent[], depth: number, fieldId: string | null): void => {
    for (let index = components.length - 1; index >= 0; index -= 1) {
      const component = components[index]
      if (!component || component.type === 'zField' && depth > 0) continue
      rows.push({ id: component.id, name: component.name, type: component.type, depth, fieldId })
      if (component.type === 'zField') visit(component.children.filter((child) => child.type !== 'zField'), depth + 1, component.id)
      if (isFrame(component)) visit(component.children, depth + 1, fieldId)
    }
  }
  visit(menu.value?.components ?? [], 0, null)
  return rows
})
const pickingTile = ref(false)
const layerDragId = ref<string | null>(null)
const layerDrop = ref<{ id: string; place: LayerPlace } | null>(null)
const editingFieldId = computed(() => {
  if (!menu.value || !session.zFieldEdit?.startsWith(`${menu.value.id}/`)) return null
  return session.zFieldEdit.slice(menu.value.id.length + 1)
})
const scriptKey = computed(() => (project.workspace.activeTab.startsWith('script:') ? project.workspace.activeTab.slice(7) : ''))
const scriptReference = computed(() => (scriptKey.value ? scriptDocs(project.assets, scriptKey.value) : []))
const mixinAsset = computed(() => {
  const key = scriptKey.value
  if (!key.startsWith('asset:')) return null
  const asset = project.asset(key.slice(6))
  return asset?.type === 'mixin' ? asset : null
})
const scriptAsset = computed(() => {
  const key = scriptKey.value
  if (!key.startsWith('asset:')) return null
  const asset = project.asset(key.slice(6))
  return asset?.type === 'script' ? asset : null
})
const scriptIsGlobal = computed(() => {
  const id = scriptAsset.value?.id
  return id ? (project.meta?.globalScriptIds.includes(id) ?? false) : false
})
const focused = computed(() => {
  if (project.workspace.activeTab !== 'editor') return null
  const id = project.focusedWindow?.assetId ?? null
  return project.asset(id)
})

function layerLocked(id: string): boolean {
  const fieldId = editingFieldId.value
  if (!fieldId || !menu.value) return false
  if (id === fieldId) return false
  const field = menu.value.components.find((component) => component.id === fieldId)
  return !(field?.type === 'zField' && field.children.some((child) => child.id === id))
}

function selectLayer(id: string): void {
  if (layerLocked(id)) return
  session.selectedComponentId = id
}

function onLayerDragStart(id: string, event: DragEvent): void {
  layerDragId.value = id
  event.dataTransfer?.setData('text/plain', id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onLayerDragOver(id: string, event: DragEvent): void {
  const dragId = layerDragId.value
  if (!dragId || dragId === id) return
  const dragged = layerRows.value.find((row) => row.id === dragId)
  const target = layerRows.value.find((row) => row.id === id)
  if (!dragged || !target) return
  if (dragged.type === 'zField' && target.fieldId) return
  event.preventDefault()
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const offset = event.clientY - bounds.top
  const intoField = target.type === 'zField' && dragged.type !== 'zField' && offset > bounds.height * 0.25 && offset < bounds.height * 0.75
  layerDrop.value = { id, place: intoField ? 'inside' : offset < bounds.height / 2 ? 'above' : 'below' }
}

function onLayerDrop(id: string, event: DragEvent): void {
  event.preventDefault()
  const dragId = layerDragId.value
  const drop = layerDrop.value
  layerDragId.value = null
  layerDrop.value = null
  if (!menu.value || !dragId || !drop || drop.id !== id) return
  project.placeComponent(menu.value.id, dragId, id, drop.place)
}

function onLayerDragEnd(): void {
  layerDragId.value = null
  layerDrop.value = null
}

function menuName(id: string): string {
  const asset = project.asset(id)
  return asset ? assetLocation(asset.relativePath) : 'Missing menu'
}

function forget(key: keyof ComponentOverride): void {
  if (!menu.value || !selected.value) return
  play.clearOverride(menu.value.id, selected.value.id, key)
}

function openMenu(event: Event): void {
  play.open((event.target as HTMLSelectElement).value)
}

function numberValue(event: Event): number | null {
  const value = Number((event.target as HTMLInputElement).value)
  return Number.isFinite(value) ? value : null
}

function setRect(key: 'x' | 'y' | 'width' | 'height', event: Event): void {
  const value = numberValue(event)
  const canvas = menu.value
  if (!canvas || !selected.value || value === null) return
  project.patchComponent(canvas.id, selected.value.id, (component) => {
    const grid = canvas.snapToGrid ? canvas.gridSize : 0
    let next = Math.round(value)
    if ((key === 'x' || key === 'y') && grid > 0) next = Math.round(value / grid) * grid
    if ((key === 'width' || key === 'height') && component.type !== 'tilemap' && grid > 0) next = Math.round(value / grid) * grid
    component[key] = next
    if (component.type !== 'tilemap') return
    const cell = tilemapCellSize(component, project.assets)
    const fitted = fitTileSpan(component, cell.tileWidth, cell.tileHeight)
    component.x = fitted.x
    component.y = fitted.y
    component.width = fitted.width
    component.height = fitted.height
    const size = mapSize(component.width, component.height, cell.tileWidth, cell.tileHeight)
    component.cells = pruneCells(component.cells, size.cols, size.rows)
  })
  if (key === 'x' || key === 'y') forget(key)
  if (selected.value.type === 'tilemap' && (key === 'width' || key === 'height')) forget('cells')
}

function setName(event: Event): void {
  if (!menu.value || !selected.value) return
  const value = (event.target as HTMLInputElement).value
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    component.name = value
  })
}

function setButtonText(event: Event): void {
  patchButton((component) => {
    component.text = (event.target as HTMLInputElement).value
  })
  forget('text')
}

function setFont(event: Event): void {
  patchButton((component) => {
    component.fontFamily = (event.target as HTMLSelectElement).value
  })
}

function setMixinShape(event: Event): void {
  const mixin = mixinAsset.value
  const value = (event.target as HTMLSelectElement).value
  if (!mixin) return
  project.setMixinShape(mixin.id, value === 'paragraph' ? 'paragraph' : 'inline')
}

function setScriptGlobal(event: Event): void {
  const script = scriptAsset.value
  if (!script) return
  void project.setScriptGlobal(script.id, (event.target as HTMLInputElement).checked)
}

function setFontSize(event: Event): void {
  const value = numberValue(event)
  if (value === null) return
  patchButton((component) => {
    component.fontSize = Math.min(999, Math.max(1, Math.round(value)))
  })
}

function setColor(event: Event): void {
  patchButton((component) => {
    component.color = (event.target as HTMLInputElement).value
  })
}

function setImage(id: string | null): void {
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'image') return
    component.imageId = id
    if (id) applyIntrinsicSize(component, project.assets)
  })
  forget('imageRef')
}

function setImageFit(event: Event): void {
  const fit = (event.target as HTMLSelectElement).value === 'tile' ? 'tile' : 'stretch'
  if (!menu.value || selected.value?.type !== 'image') return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'image') component.fit = fit
  })
}

function setTint(event: Event): void {
  const tint = (event.target as HTMLInputElement).value
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    component.tint = tint
  })
  forget('tint')
}

function setColliderShape(event: Event): void {
  const shape = (event.target as HTMLSelectElement).value === 'circle' ? 'circle' : 'square'
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'collider') component.shape = shape
  })
}

function setColliderTags(event: Event): void {
  const tags = (event.target as HTMLInputElement).value
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'collider') component.tags = tags
  })
}

function setColliderEnabled(event: Event): void {
  const enabled = (event.target as HTMLInputElement).checked
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'collider') component.enabled = enabled
  })
  forget('enabled')
}

function setVisible(event: Event): void {
  const visible = (event.target as HTMLInputElement).checked
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    component.visible = visible
  })
  forget('visible')
}

function setButtonAsset(id: string | null): void {
  patchButton((component) => {
    component.buttonId = id
    if (id) applyIntrinsicSize(component, project.assets)
  })
  forget('buttonRef')
}

function resetSize(): void {
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    applyIntrinsicSize(component, project.assets)
  })
}

function setHandle(event: Event): void {
  if (!menu.value || !selected.value) return
  const input = event.target as HTMLInputElement
  const handle = input.value.trim()
  const problem = handle ? handleProblem(handle) : null
  if (problem) {
    rejectFieldCommit()
    session.fail(problem)
    input.value = selected.value.handle
    return
  }
  const taken = handleTaken(menu.value.components, handle, selected.value.id)
  if (handle && taken) {
    rejectFieldCommit()
    session.fail('That script id is already used on this menu.')
    input.value = selected.value.handle
    return
  }
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    component.handle = handle
  })
}

function setComposite(id: string | null): void {
  if (!menu.value || selected.value?.type !== 'composite') return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'composite') return
    component.compositeId = id
    if (id) applyIntrinsicSize(component, project.assets)
  })
}

function setCompositeEnabled(event: Event): void {
  if (!menu.value || selected.value?.type !== 'composite') return
  const enabled = (event.target as HTMLInputElement).checked
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'composite') component.enabled = enabled
  })
  forget('enabled')
}

function setSprite(id: string | null): void {
  if (!menu.value || selected.value?.type !== 'sprite') return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'sprite') return
    component.spriteId = id
    component.animationId = null
    if (id) applyIntrinsicSize(component, project.assets)
  })
  forget('spriteRef')
  forget('animation')
  forget('frame')
}

/** A new starting animation keeps the same pixel scale. */
function setStartingAnimation(event: Event): void {
  const sprite = selectedSprite.value
  if (!menu.value || selected.value?.type !== 'sprite' || !sprite) return
  const animationId = (event.target as HTMLSelectElement).value || null
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'sprite') return
    const before = startingAnimation(sprite, component.animationId)
    const after = startingAnimation(sprite, animationId)
    component.animationId = animationId
    if (!after || !(after.width > 0)) return
    if (before && before.width > 0) {
      component.width *= after.width / before.width
      component.height *= after.height / before.height
    } else {
      component.width = after.width
      component.height = after.height
    }
  })
  forget('animation')
  forget('frame')
}

function setSpriteFlag(key: 'playOnOpen' | 'flipX' | 'flipY' | 'enabled', event: Event): void {
  if (!menu.value || selected.value?.type !== 'sprite') return
  const value = (event.target as HTMLInputElement).checked
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'sprite') component[key] = value
  })
  forget(key === 'playOnOpen' ? 'playing' : key)
}

function openComposite(): void {
  if (selected.value?.type !== 'composite' || !selected.value.compositeId) return
  project.openAsset(selected.value.compositeId)
}

function setTileTileset(id: string | null): void {
  if (!menu.value || selected.value?.type !== 'tile') return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'tile') return
    component.tilesetId = id
    if (id) applyIntrinsicSize(component, project.assets)
  })
  forget('tilesetRef')
  forget('tileX')
  forget('tileY')
}

const tilePreview = computed(() => {
  const component = selected.value
  if (component?.type !== 'tile' || !component.tilesetId) return null
  const sheet = tilesetById(project.assets, component.tilesetId)
  const picture = sheet ? imageForTileset(sheet, project.assets) : null
  if (!sheet || !picture?.file || sheet.tileWidth < 1 || sheet.tileHeight < 1) return null
  const grid = tileGrid(sheet.tileWidth, sheet.tileHeight, picture.width, picture.height)
  if (component.tileX < 0 || component.tileY < 0 || component.tileX >= grid.cols || component.tileY >= grid.rows) return null
  const span = mergeAt(sheet.merges, component.tileX, component.tileY)
  const scale = 48 / sheet.tileWidth
  return {
    style: {
      width: '48px',
      height: `${Math.min(96, sheet.tileHeight * scale)}px`,
      backgroundImage: `url("${fileUrl(picture.file)}")`,
      backgroundSize: `${picture.width * scale}px ${picture.height * scale}px`,
      backgroundPosition: `${-component.tileX * 48}px ${-component.tileY * sheet.tileHeight * scale}px`
    },
    merged: span.width > 1 || span.height > 1
  }
})

function confirmTile(tileX: number, tileY: number): void {
  pickingTile.value = false
  if (!menu.value || selected.value?.type !== 'tile') return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'tile') return
    component.tileX = tileX
    component.tileY = tileY
  })
  forget('tileX')
  forget('tileY')
}

watch(
  () => (selected.value?.type === 'tile' ? `${selected.value.id}:${selected.value.tilesetId ?? ''}` : ''),
  () => {
    pickingTile.value = false
  }
)

function setTilemapCell(key: 'tileWidth' | 'tileHeight', event: Event): void {
  const value = numberValue(event)
  if (!menu.value || selected.value?.type !== 'tilemap' || value === null) return
  const next = Math.max(1, Math.floor(value))
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type !== 'tilemap') return
    component[key] = next
    const cell = tilemapCellSize(component, project.assets)
    const fitted = fitTileSpan(component, cell.tileWidth, cell.tileHeight)
    component.x = fitted.x
    component.y = fitted.y
    component.width = fitted.width
    component.height = fitted.height
    const size = mapSize(component.width, component.height, cell.tileWidth, cell.tileHeight)
    component.cells = pruneCells(component.cells, size.cols, size.rows)
  })
  forget('cells')
}

function openTileset(id: string | null): void {
  if (id) project.openAsset(id)
}

const editingTilemap = computed(() => menu.value && selected.value ? session.tilemapEdit === `${menu.value.id}/${selected.value.id}` : false)

function editTilemap(): void {
  if (!menu.value || selected.value?.type !== 'tilemap') return
  const key = `${menu.value.id}/${selected.value.id}`
  session.zFieldEdit = null
  session.tilemapEdit = session.tilemapEdit === key ? null : key
}

const editingZField = computed(() => (menu.value && selected.value ? session.zFieldEdit === `${menu.value.id}/${selected.value.id}` : false))
const frameParent = computed(() => (menu.value && selected.value ? enclosingFrame(menu.value.components, selected.value.id) : null))
function frameLocks(axis: 'x' | 'y' | 'width' | 'height'): boolean {
  const frame = frameParent.value
  return frame ? frameLocksAxis(frame, axis) : false
}

function editZField(): void {
  if (!menu.value || selected.value?.type !== 'zField') return
  const key = `${menu.value.id}/${selected.value.id}`
  session.tilemapEdit = null
  session.zFieldEdit = session.zFieldEdit === key ? null : key
}

function setZ(event: Event): void {
  const value = numberValue(event)
  if (!menu.value || !selected.value || value === null) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    component.z = value
  })
  forget('z')
}

function setScenePersistent(event: Event): void {
  if (menu.value?.type !== 'scene') return
  const persistent = (event.target as HTMLInputElement).checked
  project.patchAsset(menu.value.id, (asset) => {
    if (asset.type === 'scene') asset.persistent = persistent
  })
}

function setScene(id: string | null): void {
  if (!menu.value || selected.value?.type !== 'sceneViewer') return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'sceneViewer') component.sceneId = id
  })
  forget('sceneRef')
}

function setView(key: 'viewX' | 'viewY' | 'scale', event: Event): void {
  const value = numberValue(event)
  if (!menu.value || selected.value?.type !== 'sceneViewer' || value === null) return
  const next = key === 'scale' ? Math.floor(value) : value
  if (key === 'scale' && next < 1) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'sceneViewer') component[key] = next
  })
  forget(key)
}

function setScaleWithViewer(event: Event): void {
  if (!menu.value || selected.value?.type !== 'sceneViewer') return
  const scaleWithViewer = (event.target as HTMLInputElement).checked
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    if (component.type === 'sceneViewer') component.scaleWithViewer = scaleWithViewer
  })
}

function openScene(): void {
  if (selected.value?.type !== 'sceneViewer' || !selected.value.sceneId) return
  project.openAsset(selected.value.sceneId)
}

function setEnabled(event: Event): void {
  const enabled = (event.target as HTMLInputElement).checked
  patchButton((component) => {
    component.enabled = enabled
  })
  forget('enabled')
}

function setComponentScript(id: string | null): void {
  if (!menu.value || !selected.value) return
  project.patchComponent(menu.value.id, selected.value.id, (component) => {
    component.scriptId = id
  })
}

function createComponentScript(): void {
  if (!menu.value || !selected.value) return
  project.createComponentScript(menu.value.id, selected.value.id)
}

function editComponentScript(): void {
  if (!menu.value || !selected.value) return
  project.openScriptTab(`component:${menu.value.id}:${selected.value.id}`)
}

function deleteComponentScript(): void {
  if (!menu.value || !selected.value) return
  project.deleteComponentScript(menu.value.id, selected.value.id)
}

function patchButton(recipe: (component: ButtonComponent) => void): void {
  if (!menu.value || selected.value?.type !== 'button') return
  const componentId = selected.value.id
  project.patchComponent(menu.value.id, componentId, (component) => {
    if (component.type === 'button') recipe(component)
  })
}
</script>

<template>
  <div class="inspector">
    <template v-if="project.workspace.activeTab === 'game'">
      <p>Entry point: {{ project.entryMenu?.name ?? 'None' }}</p>
      <label class="field">
        <span class="field-label">Open menu</span>
        <select :value="play.currentId ?? ''" :disabled="!play.running" @change="openMenu">
          <option value="" disabled>Choose a menu</option>
          <option v-for="item in project.menus" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
      </label>
      <div class="inline-actions">
        <button class="btn primary" type="button" :disabled="!project.meta?.entryMenuId || play.started" @click="play.start(project.meta?.entryMenuId ?? null)">Start</button>
        <button class="btn" type="button" :disabled="!play.started" @click="play.stop()">Stop</button>
        <button class="btn" type="button" :disabled="!play.started" @click="play.togglePause()">{{ play.paused ? 'Resume' : 'Pause' }}</button>
      </div>
      <div class="inline-actions">
        <button class="btn" type="button" :disabled="!play.canBack" @click="play.back()">Back</button>
        <button class="btn" type="button" :disabled="!play.canForward" @click="play.forward()">Forward</button>
        <button class="btn" type="button" :disabled="!play.started || !project.meta?.entryMenuId" @click="play.reset(project.meta?.entryMenuId ?? null)">Restart</button>
      </div>
      <div>
        <div class="field-label">Navigation</div>
        <ol v-if="play.history.length > 0" class="history">
          <li v-for="(id, index) in play.history" :key="`${id}-${index}`">
            <button type="button" :class="{ current: index === play.index }" :disabled="!play.running" @click="play.jump(index)">{{ menuName(id) }}</button>
          </li>
        </ol>
        <p v-else class="tree-hint">Navigation history will appear here.</p>
      </div>
      <div>
        <div class="field-label">Console</div>
        <div v-if="play.logs.length === 0" class="tree-hint">Print output and script errors appear here.</div>
        <div v-else class="console">
          <p v-for="(entry, index) in play.logs" :key="index" :class="entry.tone">{{ entry.text }}</p>
        </div>
      </div>
    </template>

    <template v-else-if="menu">
      <div v-if="menu.type === 'scene'">
        <label class="check">
          <input type="checkbox" :checked="menu.persistent" @change="setScenePersistent" />
          <span>Persistent</span>
        </label>
        <p class="tree-hint">Keeps this scene's script values, and the changes scripts make to its components, when the menu changes. The next Scene Viewer shows that same state. Restarting the game starts it over.</p>
      </div>
      <div>
        <div class="field-label">Components</div>
        <button
          v-for="row in layerRows"
          :key="row.id"
          class="layer"
          :class="{
            selected: row.id === selected?.id,
            child: row.depth > 0,
            'is-locked': layerLocked(row.id),
            'drop-above': layerDrop?.id === row.id && layerDrop.place === 'above',
            'drop-below': layerDrop?.id === row.id && layerDrop.place === 'below',
            'drop-inside': layerDrop?.id === row.id && layerDrop.place === 'inside'
          }"
          type="button"
          draggable="true"
          @click="selectLayer(row.id)"
          @dragstart="onLayerDragStart(row.id, $event)"
          @dragover="onLayerDragOver(row.id, $event)"
          @drop="onLayerDrop(row.id, $event)"
          @dragend="onLayerDragEnd"
        >
          <span>{{ row.name || 'Untitled' }}</span>
          <span>{{ row.type }}</span>
        </button>
        <p v-if="layerRows.length === 0" class="tree-hint">Right-click the canvas to add a component.</p>
        <p v-else class="tree-hint">Drag a row to reorder it. Drop it on a Z field to move it inside.</p>
      </div>
      <template v-if="selected">
        <label class="field">
          <span class="field-label">Name</span>
          <input :value="selected.name" @input="setName" />
        </label>
        <label class="field">
          <span class="field-label">Script id</span>
          <input :value="selected.handle" spellcheck="false" @change="setHandle" />
        </label>
        <template v-if="selected.type === 'collider'">
          <label class="field">
            <span class="field-label">Shape</span>
            <select :value="selected.shape" @change="setColliderShape">
              <option value="square">Square</option>
              <option value="circle">Circle</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Tags</span>
            <input :value="selected.tags.join(', ')" spellcheck="false" @change="setColliderTags" />
          </label>
          <label class="check">
            <input type="checkbox" :checked="selected.enabled" @change="setColliderEnabled" />
            <span>Enabled</span>
          </label>
          <p class="tree-hint">A square fills this box. A circle is the ellipse that fills it. Separate tags with commas. The outline shows in the editor only.</p>
        </template>
        <template v-if="selected.type === 'tile'">
          <AssetSelect label="Tileset" type="tileset" clearable :model-value="selected.tilesetId" @update:model-value="setTileTileset" />
          <div class="tile-choice">
            <button class="tile-preview" type="button" :class="{ merged: tilePreview?.merged }" :style="tilePreview?.style" :disabled="!selected.tilesetId" @click="pickingTile = true"></button>
            <button class="btn" type="button" :disabled="!selected.tilesetId" @click="pickingTile = true">Choose tile</button>
          </div>
          <p class="tree-hint">Column {{ selected.tileX }}, row {{ selected.tileY }}. Choose tile opens the sheet. Click a cell, then use it. This box is one cell. A merged picture hangs off it, and resizing stretches that picture.</p>
          <button class="btn" type="button" :disabled="!selected.tilesetId" @click="openTileset(selected.tilesetId)">Open tileset</button>
          <TilePicker
            v-if="pickingTile && selected.tilesetId"
            :tileset-id="selected.tilesetId"
            :tile-x="selected.tileX"
            :tile-y="selected.tileY"
            @confirm="confirmTile"
            @cancel="pickingTile = false"
          />
        </template>
        <template v-else-if="selected.type === 'tilemap'">
          <div class="grid-2">
            <label class="field"><span class="field-label">Cell width</span><input type="number" min="1" step="1" :value="tilemapCellSize(selected, project.assets).tileWidth" @change="setTilemapCell('tileWidth', $event)" /></label>
            <label class="field"><span class="field-label">Cell height</span><input type="number" min="1" step="1" :value="tilemapCellSize(selected, project.assets).tileHeight" @change="setTilemapCell('tileHeight', $event)" /></label>
          </div>
          <button class="btn" type="button" @click="editTilemap">{{ editingTilemap ? 'Done painting' : 'Edit tiles' }}</button>
          <p class="tree-hint">Edit tiles paints this map in place. Pick a tileset in the palette, then a tile. Each cell keeps that tileset. Cell width and height are this map's grid, and the map's width and height stay on whole cells.</p>
        </template>
        <template v-if="selected.type === 'sprite'">
          <AssetSelect label="Sprite" type="sprite" clearable :model-value="selected.spriteId" @update:model-value="setSprite" />
          <label v-if="selectedSprite" class="field">
            <span class="field-label">Starting animation</span>
            <select :value="selected.animationId ?? ''" @change="setStartingAnimation">
              <option value="">Sprite default</option>
              <option v-for="item in selectedSprite.animations" :key="item.id" :value="item.id">{{ item.name }}</option>
            </select>
          </label>
          <label class="check"><input type="checkbox" :checked="selected.playOnOpen" @change="setSpriteFlag('playOnOpen', $event)" /><span>Play on open</span></label>
          <label class="check"><input type="checkbox" :checked="selected.flipX" @change="setSpriteFlag('flipX', $event)" /><span>Flip horizontal</span></label>
          <label class="check"><input type="checkbox" :checked="selected.flipY" @change="setSpriteFlag('flipY', $event)" /><span>Flip vertical</span></label>
          <label class="check"><input type="checkbox" :checked="selected.enabled" @change="setSpriteFlag('enabled', $event)" /><span>Enabled</span></label>
          <button class="btn" type="button" :disabled="!selected.spriteId" @click="selected.spriteId && project.openAsset(selected.spriteId)">Open sprite</button>
          <p class="tree-hint">X and Y place the sprite's origin. Width and height set the scale, measured on the starting animation.</p>
        </template>
        <template v-if="selected.type === 'composite'">
          <AssetSelect
            label="Composite"
            type="composite"
            clearable
            :blocked-ids="blockedComposites"
            :model-value="selected.compositeId"
            @update:model-value="setComposite"
          />
          <label class="check">
            <input type="checkbox" :checked="selected.enabled" @change="setCompositeEnabled" />
            <span>Enabled</span>
          </label>
          <button class="btn" type="button" :disabled="!selected.compositeId" @click="openComposite">Open composite</button>
          <p class="tree-hint">X and Y place this composite's origin. Set the origin on the composite's canvas.</p>
        </template>
        <template v-else-if="selected.type === 'sceneViewer'">
          <AssetSelect label="Scene" type="scene" clearable :model-value="selected.sceneId" @update:model-value="setScene" />
          <label class="field"><span class="field-label">View X</span><input type="number" :value="selected.viewX" @change="setView('viewX', $event)" /></label>
          <label class="field"><span class="field-label">View Y</span><input type="number" :value="selected.viewY" @change="setView('viewY', $event)" /></label>
          <label class="field"><span class="field-label">Scale</span><input type="number" min="1" step="1" :value="selected.scale" @change="setView('scale', $event)" /></label>
          <label class="check">
            <input type="checkbox" :checked="selected.scaleWithViewer" @change="setScaleWithViewer" />
            <span>Scale with the viewer</span>
          </label>
          <p class="tree-hint">Scale is how many pixels one scene pixel occupies. With this on, a larger viewer enlarges those pixels. With this off, a larger viewer shows more of the scene.</p>
          <button class="btn" type="button" :disabled="!selected.sceneId" @click="openScene">Open scene</button>
          <AssetSelect label="Script" type="script" clearable :model-value="selected.scriptId" @update:model-value="setComponentScript" />
          <div class="stack-actions">
            <button class="btn" type="button" :disabled="selected.script.trim().length > 0" @click="createComponentScript">Create Script</button>
            <button class="btn" type="button" :disabled="selected.script.trim().length === 0" @click="editComponentScript">Edit Script</button>
            <button class="btn danger" type="button" :disabled="selected.script.trim().length === 0" @click="deleteComponentScript">Delete Script</button>
          </div>
        </template>
        <template v-else>
          <AssetSelect label="Script" type="script" clearable :model-value="selected.scriptId" @update:model-value="setComponentScript" />
          <div class="stack-actions">
            <button class="btn" type="button" :disabled="selected.script.trim().length > 0" @click="createComponentScript">Create Script</button>
            <button class="btn" type="button" :disabled="selected.script.trim().length === 0" @click="editComponentScript">Edit Script</button>
            <button class="btn danger" type="button" :disabled="selected.script.trim().length === 0" @click="deleteComponentScript">Delete Script</button>
          </div>
        </template>
        <template v-if="selected.type === 'zField'">
          <button class="btn" type="button" @click="editZField">{{ editingZField ? 'Done' : 'Edit components' }}</button>
          <p class="tree-hint">Edit components keeps selection on this field and the pieces inside it. Right-click the canvas to add one. Pieces before the field draw behind all of them, and pieces after draw in front. Inside the field, a higher Z draws in front.</p>
        </template>
        <label v-if="zChild" class="field">
          <span class="field-label">Z</span>
          <input type="number" :value="selected.z ?? 0" @change="setZ" />
        </label>
        <div v-if="selected.type !== 'zField'" class="grid-2">
          <label class="field"><span class="field-label">X</span><input type="number" :value="selected.x" :disabled="frameLocks('x')" @change="setRect('x', $event)" /></label>
          <label class="field"><span class="field-label">Y</span><input type="number" :value="selected.y" :disabled="frameLocks('y')" @change="setRect('y', $event)" /></label>
          <label class="field"><span class="field-label">Width</span><input type="number" :value="selected.width" :disabled="frameLocks('width')" @change="setRect('width', $event)" /></label>
          <label class="field"><span class="field-label">Height</span><input type="number" :value="selected.height" :disabled="frameLocks('height')" @change="setRect('height', $event)" /></label>
        </div>
        <p v-if="frameParent" class="tree-hint">A frame places this component.</p>
        <button v-if="sizedComponent" class="btn" type="button" :disabled="!naturalSize" @click="resetSize">Reset size</button>
        <label class="field">
          <span class="field-label">Color</span>
          <input type="color" :value="selected.tint" @input="setTint" />
        </label>
        <label class="check">
          <input type="checkbox" :checked="selected.visible" @change="setVisible" />
          <span>Visible</span>
        </label>
        <div class="inline-actions">
          <button class="btn" type="button" @click="project.moveComponent(menu.id, selected.id, 1)">Forward</button>
          <button class="btn" type="button" @click="project.moveComponent(menu.id, selected.id, -1)">Backward</button>
          <button class="btn danger" type="button" @click="project.removeComponent(menu.id, selected.id)">Delete</button>
        </div>
        <AssetSelect
          v-if="selected.type === 'image'"
          label="Image"
          type="image"
          clearable
          :model-value="selected.imageId"
          @update:model-value="setImage"
        />
        <label v-if="selected.type === 'image'" class="field">
          <span class="field-label">Fit</span>
          <select :value="selected.fit" @change="setImageFit">
            <option value="stretch">Stretch</option>
            <option value="tile">Tile</option>
          </select>
        </label>
        <template v-if="selected.type === 'button'">
          <AssetSelect
            label="Button"
            type="button"
            clearable
            :model-value="selected.buttonId"
            @update:model-value="setButtonAsset"
          />
          <label class="check">
            <input type="checkbox" :checked="selected.enabled" @change="setEnabled" />
            <span>Enabled</span>
          </label>
          <label class="field">
            <span class="field-label">Text</span>
            <input :value="selected.text" @input="setButtonText" />
          </label>
          <label class="field">
            <span class="field-label">Font</span>
            <select :value="selected.fontFamily" @change="setFont">
              <option v-for="font in BUILTIN_FONTS" :key="font.value" :value="font.value">{{ font.label }}</option>
            </select>
          </label>
          <div class="grid-2">
            <label class="field">
              <span class="field-label">Font size</span>
              <input type="number" min="1" max="999" :value="selected.fontSize" @change="setFontSize" />
            </label>
            <label class="field">
              <span class="field-label">Text color</span>
              <input type="color" :value="selected.color" @input="setColor" />
            </label>
          </div>
        </template>
        <ComponentFields
          v-if="selected.type !== 'image' && selected.type !== 'button' && selected.type !== 'composite' && selected.type !== 'sprite' && selected.type !== 'sceneViewer' && selected.type !== 'zField'"
          :menu-id="menu.id"
          :component="selected"
        />
        <ScriptProperties :menu-id="menu.id" :component="selected" />
      </template>
      <p v-else class="tree-hint">Select a component to edit its rectangle, asset, and label.</p>
    </template>

    <template v-else-if="scriptKey">
      <p>{{ mixinAsset ? 'Mixin' : 'Script' }}</p>
      <label v-if="scriptAsset" class="check">
        <input type="checkbox" :checked="scriptIsGlobal" @change="setScriptGlobal" />
        <span>Global</span>
      </label>
      <p v-if="scriptAsset" class="tree-hint">Runs when play starts, before the entry menu. Every script can call its functions. Reorder global scripts in Properties.</p>
      <label v-if="mixinAsset" class="field">
        <span class="field-label">Shape</span>
        <select :value="mixinAsset.shape" @change="setMixinShape">
          <option value="inline">Inline</option>
          <option value="paragraph">Paragraph</option>
        </select>
      </label>
      <section v-for="doc in scriptReference" :key="doc.title" class="script-api">
        <p>{{ doc.title }}</p>
        <p v-if="doc.note" class="tree-hint">{{ doc.note }}</p>
        <div v-for="block in doc.blocks" :key="block.label">
          <p class="script-api-label">{{ block.label }}</p>
          <p v-for="entry in block.entries" :key="entry.name" class="tree-hint"><code>{{ entry.label ?? entry.name }}</code> {{ entry.detail }}</p>
        </div>
      </section>
    </template>

    <template v-else-if="project.workspace.activeTab.startsWith('collection:')">
      <p>Collection</p>
      <p class="tree-hint">Edit the template and the entries in the collection tab. A script loads it with <code>game.loadCollection</code>, changes that copy with <code>set</code>, <code>add</code>, and <code>remove</code>, and keeps the changes with <code>save</code> and <code>load</code>.</p>
    </template>

    <template v-else-if="project.workspace.activeTab.startsWith('sprite:')">
      <p>Sprite</p>
      <p class="tree-hint">Animations are listed on the left, with their frames along the bottom. Drag the origin marker on the preview to choose the point that a Sprite component's X and Y place.</p>
    </template>

    <template v-else-if="project.workspace.activeTab.startsWith('book:')">
      <p>Book</p>
      <p class="tree-hint">Chapters and pages are listed on the left. Click a page to edit it. Right-click a chapter or page to add, rename, duplicate, or delete. A new page stays in the tree until you click it. Page data is a field list shared by every page. A script shows a page with <code>viewer:load</code> and reads it with <code>viewer:get</code>.</p>
    </template>

    <template v-else-if="focused">
      <p>{{ focused.type }} asset</p>
      <p>{{ focused.name }}</p>
      <p class="tree-hint">{{ focused.relativePath }}</p>
    </template>
    <template v-else-if="project.focusedWindow?.assetId === GAME_PROPERTIES_WINDOW">
      <p>Properties</p>
      <p class="tree-hint">The title, icon, and author are edited in the Properties window.</p>
    </template>
    <template v-else-if="project.focusedWindow?.assetId === INPUT_STYLE_WINDOW">
      <p>Input style</p>
      <p class="tree-hint">Page text fields and dropdowns use this style. A page viewer and a single field can add to it.</p>
    </template>
    <p v-else class="tree-hint">Open an image, button, or panel from the project tree.</p>
  </div>
</template>
