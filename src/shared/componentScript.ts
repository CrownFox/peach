import type { MenuComponent } from './types'

const colorNote = '-- self.x        horizontal position, in the same pixels as the editor\n-- self.y        vertical position, in the same pixels as the editor\n-- self.width    width. A negative width flips left to right\n-- self.height   height. A negative height flips top to bottom\n-- self.z        draw order inside a Z field. Higher draws in front\n-- self.visible  true or false. False hides this component\n-- self.enabled  true or false. False means the player cannot use this\n-- self.color    a color such as "#ff8800". White "#ffffff" leaves this unchanged\n-- self.type     the component type. It cannot be changed\n-- self.name     the name from the editor. It cannot be changed\n-- parent       the menu, scene, composite, or frame this component sits on\n-- onMouseDown, onMouseUp, onMouseEnter, and onMouseLeave follow the pointer.\n-- game.getMousePosition() returns x and y on the open menu.\n'

const componentNote = '-- function greet() can be called on this component from outside. local function stays private.\n' + colorNote

const onLoadScript = `function onLoad()

end
`

const buttonScript = `${componentNote}-- Called when this button is clicked.
-- self.text           the label
-- self.enabled        true or false. False shows the disabled image and ignores clicks.
-- self.button         a button path, such as "ui/Continue"
-- self.defaultImage   an image path
-- self.pressedImage   an image path
-- self.disabledImage  an image path
-- self:click()        runs onInteract
${onLoadScript}function onInteract()

end
`

const imageScript = `${componentNote}-- Called when this image is clicked.
-- self.image    an image path, such as "ui/Portrait"
-- self:click()  runs onInteract
${onLoadScript}function onInteract()

end
`

const spriteScript = `${componentNote}-- Called when this sprite is clicked.
-- self.sprite     a sprite path, such as "sprites/Hero"
-- self.animation  the animation name. A different name starts it.
-- self.frame      1 is the first frame
-- self.playing    self.finished
-- self.flipX      self.flipY
-- self:start()    self:stop()    self:resume()
-- Playback events: onFrame(frame, animation), onFrameEvent(event),
-- onLoop(animation), onFinish(animation)
${onLoadScript}function onInteract()

end
`

function onChangeScript(comment: string): string {
  return `${componentNote}${comment}
${onLoadScript}function onChange()

end
`
}

export function componentScriptTemplate(type: MenuComponent['type']): string {
  if (type === 'button') return buttonScript
  if (type === 'image') return imageScript
  if (type === 'sprite') return spriteScript
  if (type === 'panel') return `${componentNote}-- self.panel   a panel path, such as "ui/Frame"\n${onLoadScript}`
  if (type === 'label') return `${componentNote}-- self.text    the label\n-- self.panel   a panel path, such as "ui/Frame"\n${onLoadScript}`
  if (type === 'meter') {
    return `${componentNote}-- self.value   a number\n-- self.min\n-- self.max\n-- self.panel   a panel path, such as "ui/Frame"\n${onLoadScript}`
  }
  if (type === 'text' || type === 'textarea') {
    return onChangeScript('-- onChange runs when the player edits this value.\n-- self.value   the text\n-- self.panel   a panel path, such as "ui/Frame"')
  }
  if (type === 'toggle') {
    return onChangeScript('-- onChange runs when the player switches this toggle.\n-- self.value   true or false\n-- self.text    the label\n-- self.panel   a panel path, such as "ui/Frame"')
  }
  if (type === 'toggleGroup') {
    return onChangeScript('-- onChange runs when the player changes the selection.\n-- self.value   the selected option id, or a list of ids when the mode is Any\n-- self.panel   a panel path, such as "ui/Frame"')
  }
  if (type === 'slider') {
    return onChangeScript('-- onChange runs when the player moves this slider.\n-- self.value   a number\n-- self.min\n-- self.max\n-- self.panel   a panel path, such as "ui/Frame"')
  }
  if (type === 'pageViewer') {
    return onChangeScript('-- onChange runs when the player edits a text field or dropdown on the page.\n-- self:load(book, "Chapter/Page")\n-- self:load(bookPage)\n-- self:get("field")\n-- self:getInput("key")\n-- self.book    a book path\n-- self.page    a chapter/page path\n-- self.panel   a panel path\n-- self.progressive   true streams the page in\n-- self.scrollable   true scrolls. false hides the rest of the page\n-- self.scrollTo   "start" or "end". A page opens on that edge and stays there while the reader is still on it\n-- self.rate   characters per second\n-- self.finished   true when the stream has finished\n-- self:start()  self:stop()  self:resume()  self:finish()')
  }
  if (type === 'composite') return `${colorNote}-- A placed composite uses the onLoad, onShow, and onUpdate on its composite asset.\n-- parent is the menu, scene, or composite that copy sits on.\n`
  if (type === 'tile') {
    return `${componentNote}-- self:setTile("tiles/Dungeon", 0, 0)\n-- self.tileset   a tileset path\n-- self.tileX   column in the tileset. 0 is the left column\n-- self.tileY   row in the tileset. 0 is the top row\n${onLoadScript}`
  }
  if (type === 'tilemap') {
    return `${componentNote}-- local path, column, row = self:getTile(0, 0)\n-- self:setTile(0, 0, "tiles/Dungeon", 1, 2)\n${onLoadScript}`
  }
  if (type === 'collider') {
    return `${componentNote}-- local hits = self:collisionWith({"solid", "hurt"})\n-- hits[1].collider   the other collider\n-- hits[1].x   its position on this menu or scene\n-- hits[1].y\n-- self.tags   the names on this collider\n-- self.shape   "square" or "circle"\n-- self.enabled   true or false. False skips this collider\n${onLoadScript}`
  }
  if (type === 'textBlock') {
    return `${componentNote}-- self.text   the words. A newline in the text starts a new line\n-- self.scrollable   true scrolls. false clips\n-- self.scrollTo   "start" or "end"\n-- self.panel   a panel path, such as "ui/Frame"\n${onLoadScript}`
  }
  if (type === 'verticalFrame' || type === 'horizontalFrame' || type === 'gridFrame') {
    return `${componentNote}-- This frame places its children. Reading x and y returns that place. Writing them fails.\n-- self.new.label("Hi")  adds a component inside this frame for the visit.\n-- self.scrollable   true scrolls. false clips. A frame opens at the start\n-- self.gap   self.padding   pixels\n-- self.alignMain   "start", "center", "end", or "space-between"\n-- self.alignCross   "start", "center", "end", or "stretch"\n-- self.panel   a panel path. With no panel, self.frameStyle is CSS for the frame\n${type === 'gridFrame' ? '-- self.flow   "row" or "column". It only picks a cell for a new or displaced child\n-- self.sizing   "content" or "fixed"\n-- self.cellWidth   self.cellHeight   fixed cell size, in pixels\n-- child:setPosition(1, 1)  moves a child. Row 1, column 1 is the first cell\n' : '-- self.count   columns in a vertical frame, or rows in a horizontal frame\n'}${onLoadScript}`
  }
  if (type === 'zField') {
    return '-- This layer has no position or size of its own. Components inside it use this canvas\'s pixels.\n-- Their z sets draw order. Higher draws in front. Equal z keeps the order in this field.\n-- self.new.label("Hi")  adds a component inside this field for the visit.\n-- self.visible  hides every component in the field.\n-- self.enabled  true or false. False skips clicks and colliders inside the field.\n-- self.color    tints those components.\n-- self.type     "zField". It cannot be changed.\n-- self.name     the name from the editor. It cannot be changed.\n-- parent is the menu, scene, or composite this field sits on.\n-- function greet() can be called on this field from outside. local function stays private.\n' + onLoadScript
  }
  if (type === 'sceneViewer') {
    return `${componentNote}-- self.viewX       left edge of the view, in scene pixels\n-- self.viewY       top edge of the view, in scene pixels\n-- self.viewWidth   scene pixels visible across the view\n-- self.viewHeight  scene pixels visible down the view\n-- self.scale       a whole number. 2 draws each scene pixel as 2 by 2\n-- self.scene       a scene path\n${onLoadScript}`
  }
  return onChangeScript('-- onChange runs when the player picks an option.\n-- self.value   the selected option id\n-- self.panel   a panel path, such as "ui/Frame"')
}
