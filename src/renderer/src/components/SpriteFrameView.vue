<script setup lang="ts">
import { computed } from 'vue'
import { spriteStamps } from '@shared/spritePlay'
import type { SpriteAnimation, SpriteAsset } from '@shared/types'
import { fileUrl } from '@/thumbs'

/** One frame on its animation's canvas, with sharp pixels. */
const props = defineProps<{ sprite: SpriteAsset; animation: SpriteAnimation; index: number; scale: number }>()

const box = computed(() => ({
  width: `${props.animation.width * props.scale}px`,
  height: `${props.animation.height * props.scale}px`
}))

const piece = computed(() => {
  const stamp = spriteStamps(props.sprite, props.animation, props.index)?.stamps.find((item) => item.imagePath)
  const picture = stamp ? props.sprite.pictures.find((item) => item.file === stamp.imagePath) : undefined
  if (!stamp || !picture) return null
  const size = props.scale
  return {
    left: `${stamp.x * size}px`,
    top: `${stamp.y * size}px`,
    width: `${stamp.width * size}px`,
    height: `${stamp.height * size}px`,
    backgroundImage: `url("${fileUrl(picture.file)}")`,
    backgroundSize: `${picture.width * size}px ${picture.height * size}px`,
    backgroundPosition: `${-stamp.crop.x * size}px ${-stamp.crop.y * size}px`
  }
})
</script>

<template>
  <div class="sprite-frame" :style="box">
    <div v-if="piece" class="sprite-frame-piece" :style="piece"></div>
  </div>
</template>
