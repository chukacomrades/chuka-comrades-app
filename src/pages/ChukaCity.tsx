import { ArrowLeft, Maximize2 } from 'lucide-react'
import './ChukaCity.css'

export default function ChukaCity() {
  const gameUrl = `${import.meta.env.BASE_URL}chuka-city/index.html`
  return <main className="city-player">
    <header className="city-player-header">
      <a href="#home"><ArrowLeft size={17} /> Chuka Comrades</a>
      <div><strong>Chuka City</strong><small>Single player missions</small></div>
      <a href={gameUrl} target="_blank" rel="noopener noreferrer" aria-label="Open game in a new tab"><Maximize2 size={17} /></a>
    </header>
    <iframe src={gameUrl} title="Chuka City single player game" allow="fullscreen; autoplay; gamepad" allowFullScreen />
  </main>
}
