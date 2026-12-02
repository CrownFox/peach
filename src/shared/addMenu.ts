import type { MenuComponent } from './types'

export type AddMenuItem = { type: MenuComponent['type']; label: string }
export type AddMenuCategory = { name: string; items: AddMenuItem[] }

const graphics: AddMenuItem[] = [
  { type: 'image', label: 'Image' },
  { type: 'panel', label: 'Panel' },
  { type: 'label', label: 'Label' },
  { type: 'meter', label: 'Meter' },
  { type: 'tile', label: 'Tile' },
  { type: 'tilemap', label: 'Tilemap' },
  { type: 'textBlock', label: 'Text Block' }
]

const input: AddMenuItem[] = [
  { type: 'button', label: 'Button' },
  { type: 'text', label: 'Text' },
  { type: 'textarea', label: 'Text area' },
  { type: 'toggle', label: 'Toggle' },
  { type: 'toggleGroup', label: 'Toggle group' },
  { type: 'slider', label: 'Slider' },
  { type: 'dropdown', label: 'Dropdown' }
]

const layout: AddMenuItem[] = [
  { type: 'composite', label: 'Composite' },
  { type: 'sceneViewer', label: 'Scene viewer' },
  { type: 'pageViewer', label: 'Page viewer' },
  { type: 'zField', label: 'Z field' },
  { type: 'verticalFrame', label: 'Vertical Frame' },
  { type: 'horizontalFrame', label: 'Horizontal Frame' },
  { type: 'gridFrame', label: 'Grid Frame' }
]

const physics: AddMenuItem[] = [{ type: 'collider', label: 'Collider' }]

export function addMenu(options: { scene: boolean; insideField: boolean; insideFrame: boolean }): AddMenuCategory[] {
  const layoutItems = layout.filter((item) => {
    if (item.type === 'sceneViewer' && options.scene) return false
    if (item.type === 'zField' && (options.insideField || options.insideFrame)) return false
    return true
  })
  return [
    { name: 'Graphics', items: graphics },
    { name: 'Input', items: input },
    { name: 'Layout', items: layoutItems },
    { name: 'Physics', items: physics }
  ].filter((category) => category.items.length > 0)
}
