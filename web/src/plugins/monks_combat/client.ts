/**
 * PROTOTYPE (#169). The client half of Monk's Combat Details: it wraps the combat panel (G5), and shows a banner for
 * each round and turn from the engine event stream (A4). The banner and the sound use the open tier: the API has no
 * call for a notice or a sound.
 */
import type { ClientApi } from '../../plugin-api/api.svelte'
import { bind } from './bound'
import MonksWrap from './MonksWrap.svelte'

let tray: HTMLDivElement | null = null

function banner(api: ClientApi, text: string): void {
  if (!tray) {
    tray = document.createElement('div')
    Object.assign(tray.style, {
      position: 'fixed', top: '56px', left: '50%', transform: 'translateX(-50%)', zIndex: '60', display: 'flex',
      flexDirection: 'column', gap: '6px', alignItems: 'center', pointerEvents: 'none',
    })
    document.body.append(tray)
    api.openTier('document.body.append(banner tray)')
  }
  const note = document.createElement('div')
  note.textContent = text
  Object.assign(note.style, {
    font: '600 15px var(--font-ui)', color: 'var(--ink)', background: 'var(--panel)', border: '1px solid var(--accent)',
    borderRadius: '999px', padding: '6px 18px', boxShadow: '0 4px 14px rgb(0 0 0 / 0.25)', transition: 'opacity 0.4s',
  })
  tray.append(note)
  setTimeout(() => (note.style.opacity = '0'), 2200)
  setTimeout(() => note.remove(), 2700)
}

function chime(): void {
  const audio = new AudioContext()
  const tone = audio.createOscillator()
  const gain = audio.createGain()
  tone.frequency.value = 660
  gain.gain.setValueAtTime(0.08, audio.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.5)
  tone.connect(gain).connect(audio.destination)
  tone.start()
  tone.stop(audio.currentTime + 0.5)
}

export function register(api: ClientApi): void {
  bind(api)
  api.wrap('combat', MonksWrap)
  api.on('round_started', (event) => banner(api, `Round ${String(event.round)}`))
  api.on('turn_started', (event) => {
    banner(api, event.side === 'party' ? "The party's turn" : "The monsters' turn")
    if (event.side === 'party') {
      chime()
      api.openTier('new AudioContext()')
    }
  })
}
