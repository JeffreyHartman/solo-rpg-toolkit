import { mount } from 'svelte'
import './theme/fonts.css'
import './theme/lantern.css'
import './theme/survey.css'
import './theme/cyanotype.css'
import './app.css'
import App from './App.svelte'
import { connect } from './lib/socket.svelte'

// PROTOTYPE (#131): loads the client half of each plugin that has one. A client half adds panels before the app mounts.
import.meta.glob('./plugins/*/client.ts', { eager: true })

connect()

export default mount(App, { target: document.getElementById('app')! })
