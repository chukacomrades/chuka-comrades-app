import { useState } from 'react'
import { ArrowLeft, ArrowRight, CarFront, MapPin, Maximize2, Package, Play, ShieldAlert, Sparkles } from 'lucide-react'
import './ChukaCity.css'

const BASE = import.meta.env.BASE_URL

export default function ChukaCity() {
  const [playing, setPlaying] = useState(false)
  const gameUrl = `${BASE}chuka-city/index.html`

  if (playing) {
    return <main className="city-player city-game">
      <header className="city-player-header">
        <a href="#home"><ArrowLeft size={17} /> Chuka Comrades</a>
        <div><strong>Chuka City 001</strong><small>Free single-player city adventure</small></div>
        <button type="button" onClick={() => setPlaying(false)} className="city-exit">Exit game</button>
        <a href={gameUrl} target="_blank" rel="noopener noreferrer" aria-label="Open game in a new tab"><Maximize2 size={17} /></a>
      </header>
      <iframe src={gameUrl} title="Chuka City 001 game" allow="fullscreen; autoplay; gamepad" allowFullScreen />
    </main>
  }

  return <main className="city-landing">
    <header className="city-landing-nav">
      <a className="city-back" href="#home"><ArrowLeft size={17} /> <span>Chuka Comrades</span></a>
      <a className="city-brand" href="#/chuka-city" aria-label="Chuka City home">
        <img src={`${BASE}chukalogo.png`} alt="Chuka University crest" />
        <span><strong>CHUKA CITY</strong><small>001 · OPEN CITY</small></span>
      </a>
      <span className="city-free"><i /> FREE TO PLAY</span>
    </header>

    <section className="city-hero" style={{ backgroundImage: `url("${BASE}chuka-city.jpeg")` }}>
      <div className="city-hero-shade" />
      <div className="city-hero-content">
        <div className="city-eyebrow"><Sparkles size={14} /> THE CHUKA CITY EXPERIENCE</div>
        <h1>YOUR CITY.<br /><em>YOUR STORY.</em></h1>
        <p className="city-lead">Explore the streets, meet the locals, get behind the wheel and take on missions. Chuka City is yours to discover.</p>
        <div className="city-hero-actions">
          <button className="city-play" onClick={() => setPlaying(true)}><Play size={18} fill="currentColor" /> PLAY NOW <ArrowRight size={17} /></button>
          <span className="city-no-pay">No subscription. No entry fee. Just play.</span>
        </div>
        <div className="city-hero-meta"><span><MapPin size={15} /> AN OPEN CITY TO EXPLORE</span><span>BUILT FOR THE CHUKA COMRADES COMMUNITY</span></div>
      </div>
      <div className="city-hero-stamp"><span>CC</span><small>EST. 001</small></div>
    </section>

    <section className="city-feature-section">
      <div className="city-section-heading"><span>WHAT'S WAITING FOR YOU</span><h2>Make the city yours.</h2></div>
      <div className="city-feature-grid">
        <article className="city-feature"><span className="city-feature-icon"><CarFront size={22} /></span><div><h3>Hit the streets</h3><p>Find a ride, cruise around the city and discover new places.</p></div></article>
        <article className="city-feature"><span className="city-feature-icon"><Package size={22} /></span><div><h3>Run missions</h3><p>Pick up packages, make deliveries and earn in-game cash.</p></div></article>
        <article className="city-feature"><span className="city-feature-icon"><ShieldAlert size={22} /></span><div><h3>Stay sharp</h3><p>Watch your surroundings, avoid trouble and keep moving.</p></div></article>
      </div>
    </section>

    <footer className="city-landing-footer"><span>CHUKA CITY 001</span><span>FREE FOR EVERYONE · SINGLE PLAYER</span><button onClick={() => setPlaying(true)}>ENTER THE CITY <ArrowRight size={15} /></button></footer>
  </main>
}
