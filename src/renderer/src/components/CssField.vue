<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { editor } from 'monaco-editor/editor/editor.api.js'
import { monacoApi } from '@/script/monaco'

const props = defineProps<{ source: string; hint: string }>()
const emit = defineEmits<{ change: [value: string] }>()
const host = ref<HTMLElement | null>(null)
let codeEditor: editor.IStandaloneCodeEditor | null = null
let applying = false

onMounted(() => {
  if (!host.value) return
  const monaco = monacoApi()
  codeEditor = monaco.editor.create(host.value, {
    value: props.source,
    language: 'peach-css',
    theme: 'peach',
    fontSize: 13,
    fontFamily: 'Cascadia Code, Consolas, monospace',
    minimap: { enabled: false },
    automaticLayout: true,
    scrollBeyondLastLine: false,
    tabSize: 2,
    wordWrap: 'on',
    lineNumbersMinChars: 2,
    fixedOverflowWidgets: true,
    quickSuggestions: { other: true, comments: false, strings: false },
    suggestOnTriggerCharacters: true,
    wordBasedSuggestions: 'off',
    padding: { top: 8, bottom: 8 }
  })
  codeEditor.onDidChangeModelContent(() => {
    if (applying || !codeEditor) return
    emit('change', codeEditor.getValue())
  })
})

watch(
  () => props.source,
  (value) => {
    if (!codeEditor || codeEditor.getValue() === value) return
    applying = true
    codeEditor.setValue(value)
    applying = false
  }
)

onBeforeUnmount(() => {
  codeEditor?.dispose()
  codeEditor = null
})
</script>

<template>
  <div class="field">
    <span class="field-label">Style</span>
    <div ref="host" class="style-code compact"></div>
  </div>
  <p class="tree-hint">{{ hint }}</p>
</template>
