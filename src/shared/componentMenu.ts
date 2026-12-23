import type { MenuComponent } from './types'

export type ComponentMenuItem = { type: MenuComponent['type']; label: string }

export type ComponentMenuGroup = { category: string; items: ComponentMenuItem[] }

export const COMPONENT_MENU: ComponentMenuGroup[] = [
  {
    category: 'Graphics',
    items: [
      { type: 'image', label: 'Image' },
      { type: 'sprite', label: 'Sprite' },
      { type: 'panel', label: 'Panel' },
      { type: 'label', label: 'Label' },
      { type: 'meter', label: 'Meter' },
      { type: 'tile', label: 'Tile' },
      { type: 'tilemap', label: 'Tilemap' },
      { type: 'textBlock', label: 'Text Block' }
    ]
  },
  {
    category: 'Input',
    items: [
      { type: 'button', label: 'Button' },
      { type: 'text', label: 'Text' },
      { type: 'textarea', label: 'Text area' },
      { type: 'toggle', label: 'Toggle' },
      { type: 'toggleGroup', label: 'Toggle group' },
      { type: 'slider', label: 'Slider' },
      { type: 'dropdown', label: 'Dropdown' }
    ]
  },
  {
    category: 'Layout',
    items: [
      { type: 'composite', label: 'Composite' },
      { type: 'sceneViewer', label: 'Scene viewer' },
      { type: 'pageViewer', label: 'Page viewer' },
      { type: 'zField', label: 'Z field' },
      { type: 'verticalFrame', label: 'Vertical Frame' },
      { type: 'horizontalFrame', label: 'Horizontal Frame' },
      { type: 'gridFrame', label: 'Grid Frame' }
    ]
  },
  {
    category: 'Physics',
    items: [{ type: 'collider', label: 'Collider' }]
  }
]

export function componentMenu(options: { scene: boolean; insideField: boolean; insideFrame: boolean }): ComponentMenuGroup[] {
  return COMPONENT_MENU.map((group) => ({
    category: group.category,
    items: group.items.filter((item) => {
      if (options.scene && item.type === 'sceneViewer') return false
      if ((options.insideField || options.insideFrame) && item.type === 'zField') return false
      return true
    })
  })).filter((group) => group.items.length > 0)
}
