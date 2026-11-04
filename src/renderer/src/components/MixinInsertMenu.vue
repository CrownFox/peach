<script setup lang="ts">
import type { MixinMenuNode } from '@shared/mixin'

defineOptions({ name: 'MixinInsertMenu' })

withDefaults(defineProps<{ nodes: MixinMenuNode[]; submenu?: boolean }>(), { submenu: false })
const emit = defineEmits<{ pick: [id: string] }>()
</script>

<template>
  <div class="context-menu mixin-menu" :class="{ 'context-submenu': submenu }" @mousedown.prevent>
    <p v-if="!submenu && nodes.length === 0" class="mixin-empty">No mixins</p>
    <template v-for="node in nodes" :key="node.kind === 'folder' ? `folder:${node.name}` : node.id">
      <div v-if="node.kind === 'folder'" class="mixin-folder">
        <button type="button">{{ node.name }}</button>
        <MixinInsertMenu submenu :nodes="node.children" @pick="emit('pick', $event)" />
      </div>
      <button v-else type="button" @click="emit('pick', node.id)">{{ node.name }}</button>
    </template>
  </div>
</template>
