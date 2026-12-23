import { defineStore } from 'pinia'
import type { ChosenPicture } from '@shared/api'

export type SpriteImportRequest = { pictures: ChosenPicture[] } & (
  | { kind: 'tree'; folder: string }
  | { kind: 'animations'; spriteId: string }
  | { kind: 'frames'; spriteId: string; animationId: string }
)

export const useSessionStore = defineStore('session', {
  state: () => ({
    selectedTreePath: '',
    selectedComponentId: null as string | null,
    tilemapEdit: null as string | null,
    zFieldEdit: null as string | null,
    renamingPath: null as string | null,
    focusNameAssetId: null as string | null,
    banner: null as string | null,
    bannerTone: 'info' as 'info' | 'error',
    /** Pictures waiting for the import dialog. */
    spriteImport: null as SpriteImportRequest | null,
    /** The animation a sprite tab should show next. */
    spriteAnimation: null as { spriteId: string; animationId: string } | null
  }),
  actions: {
    info(message: string) {
      this.banner = message
      this.bannerTone = 'info'
    },
    fail(message: string) {
      this.banner = message
      this.bannerTone = 'error'
    },
    clearBanner() {
      this.banner = null
    }
  }
})
