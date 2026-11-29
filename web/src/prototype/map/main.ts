// PROTOTYPE (#48). Entry for /prototype-map.html. Not part of the harness build.
import '../table/themes.css'
import { mount } from 'svelte'
import PrototypeMap from './PrototypeMap.svelte'
import * as engine from './engine.svelte'

;(window as unknown as { __engine: typeof engine }).__engine = engine

export default mount(PrototypeMap, { target: document.getElementById('app')! })
