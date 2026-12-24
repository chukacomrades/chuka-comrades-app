import './ChukaCity.css'

const GAME_URL = `${import.meta.env.BASE_URL}chuka-city/index.html`

export default function ChukaCity() {
  return (
    <main className="city-game-page">
      <iframe
        className="city-game-frame"
        src={GAME_URL}
        title="Chuka City 001"
        allow="fullscreen; autoplay; gamepad"
        allowFullScreen
      />
    </main>
  )
}
