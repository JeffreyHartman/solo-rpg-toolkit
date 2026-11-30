import { mount } from 'svelte'
import './theme/fonts.css'
import './theme/lantern.css'
import './theme/survey.css'
import './theme/cyanotype.css'
import './app.css'
import App from './App.svelte'
import { connect } from './lib/socket.svelte'

connect()

export default mount(App, { target: document.getElementById('app')! })
