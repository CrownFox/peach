<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { fileUrl } from '@/thumbs'
import { useProjectStore } from '@/stores/project'
import { useSessionStore } from '@/stores/session'

const props = defineProps<{ assetId: string }>()
const project = useProjectStore()
const session = useSessionStore()
const nameInput = ref<HTMLInputElement | null>(null)
const preview = ref<HTMLAudioElement | null>(null)
const asset = computed(() => {
  const item = project.asset(props.assetId)
  return item?.type === 'audio' ? item : null
})
const url = computed(() => fileUrl(asset.value?.file ?? null))
const durationText = computed(() => {
  const seconds = asset.value?.duration ?? 0
  if (!(seconds > 0)) return ''
  const whole = Math.floor(seconds)
  const minutes = Math.floor(whole / 60)
  const rest = whole % 60
  return minutes > 0 ? `${minutes}:${String(rest).padStart(2, '0')}` : `${seconds.toFixed(1)}s`
})

onMounted(async () => {
  if (session.focusNameAssetId !== props.assetId) return
  session.focusNameAssetId = null
  await nextTick()
  nameInput.value?.focus()
  nameInput.value?.select()
})

watch(url, () => {
  preview.value?.pause()
})

async function importAudio(): Promise<void> {
  if (!asset.value) return
  const source = await window.peach.chooseAudio()
  if (!source) return
  await project.importAudio(asset.value.relativePath, source)
  await rememberDuration()
}

async function rememberDuration(): Promise<void> {
  const current = asset.value
  if (!current?.file || current.duration > 0) return
  const seconds = await readDuration(fileUrl(current.file))
  if (!(seconds > 0) || !asset.value || asset.value.id !== current.id) return
  project.patchAsset(current.id, (item) => {
    if (item.type === 'audio') item.duration = seconds
  })
}

function readDuration(source: string): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio(source)
    const finish = (value: number): void => {
      audio.removeAttribute('src')
      audio.load()
      resolve(value)
    }
    audio.addEventListener('loadedmetadata', () => finish(Number.isFinite(audio.duration) ? audio.duration : 0), { once: true })
    audio.addEventListener('error', () => finish(0), { once: true })
  })
}

function rename(event: Event): void {
  if (!asset.value) return
  void project.rename(asset.value.relativePath, (event.target as HTMLInputElement).value)
}

onMounted(() => {
  void rememberDuration()
})
</script>

<template>
  <div v-if="asset" class="editor-block">
    <label class="field">
      <span class="field-label">Name</span>
      <input ref="nameInput" :value="asset.name" @change="rename" />
    </label>
    <div class="import-well">
      <audio v-if="url" ref="preview" :src="url" controls @loadedmetadata="rememberDuration" />
      <span v-else>Import a WAV, OGG, or MP3.</span>
    </div>
    <div v-if="asset.file" class="meta">
      <span v-if="durationText">{{ durationText }}</span>
      <span>{{ asset.format?.toUpperCase() }}</span>
    </div>
    <button class="btn primary" type="button" @click="importAudio">Import</button>
  </div>
</template>
