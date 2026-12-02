import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { installSceneStyles } from '@shared/sceneCss'
import App from './App.vue'
import { installFieldCommit } from './fieldCommit'
import { installShortcuts } from './shortcuts'
import './styles.css'

installSceneStyles()
installFieldCommit()
const app = createApp(App)
app.use(createPinia())
installShortcuts()
app.mount('#app')
