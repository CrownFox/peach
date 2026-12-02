<script setup lang="ts">
import { computed, ref } from 'vue'
import { fileUrl } from '@/thumbs'
import { useProjectStore } from '@/stores/project'

const project = useProjectStore()
const iconUrl = computed(() => fileUrl(project.meta?.icon ?? null))
const dragIndex = ref<number | null>(null)
const dropIndex = ref<number | null>(null)
const globalScripts = computed(() =>
  (project.meta?.globalScriptIds ?? []).flatMap((id) => {
    const asset = project.asset(id)
    return asset?.type === 'script' ? [asset] : []
  })
)

function setTitle(event: Event): void {
  const input = event.target as HTMLInputElement
  const name = input.value.trim()
  if (!name || name === project.meta?.name) {
    input.value = project.meta?.name ?? ''
    return
  }
  void project.updateMeta({ name })
}

function setAuthor(event: Event): void {
  const input = event.target as HTMLInputElement
  const author = input.value.trim()
  if (author === (project.meta?.author ?? '')) return
  void project.updateMeta({ author })
}

function onDragStart(index: number, event: DragEvent): void {
  dragIndex.value = index
  event.dataTransfer?.setData('text/plain', String(index))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}

function onDragOver(index: number): void {
  if (dragIndex.value === null) return
  dropIndex.value = index
}

function onDrop(index: number): void {
  const from = dragIndex.value
  dragIndex.value = null
  dropIndex.value = null
  if (from === null || from === index) return
  const ids = globalScripts.value.map((script) => script.id)
  const [moved] = ids.splice(from, 1)
  if (!moved) return
  ids.splice(index, 0, moved)
  void project.updateMeta({ globalScriptIds: ids })
}

function onDragEnd(): void {
  dragIndex.value = null
  dropIndex.value = null
}
</script>

<template>
  <div v-if="project.meta" class="editor-block">
    <label class="field">
      <span class="field-label">Title</span>
      <input :value="project.meta.name" @change="setTitle" />
    </label>
    <label class="field">
      <span class="field-label">Author</span>
      <input :value="project.meta.author" @change="setAuthor" />
    </label>
    <div class="import-well">
      <img v-if="iconUrl" :src="iconUrl" alt="" />
      <span v-else>Import a PNG, JPEG, WebP, or GIF.</span>
    </div>
    <div class="inline-actions">
      <button class="btn primary" type="button" @click="project.importGameIcon()">Import icon</button>
      <button class="btn" type="button" :disabled="!project.meta.icon" @click="project.clearGameIcon()">Remove</button>
    </div>
    <div class="field">
      <span class="field-label">Load order</span>
      <p class="tree-hint">Later scripts replace earlier functions of the same name.</p>
      <p v-if="globalScripts.length === 0" class="tree-hint">Check Global on a script to add it here.</p>
      <div v-else class="order-list">
        <div
          v-for="(script, index) in globalScripts"
          :key="script.id"
          class="order-row"
          :class="{ 'is-drop': dropIndex === index && dragIndex !== index, 'is-dragging': dragIndex === index }"
          draggable="true"
          @dragstart="onDragStart(index, $event)"
          @dragover.prevent="onDragOver(index)"
          @drop.prevent="onDrop(index)"
          @dragend="onDragEnd"
        >
          {{ script.name }}
        </div>
      </div>
    </div>
  </div>
</template>
