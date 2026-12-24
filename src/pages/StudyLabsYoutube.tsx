
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { LoaderCircle, PlayCircle, Search, Video } from 'lucide-react'
import { labsApi, type YtVideo } from '../lib/labs'
import './StudyLabs.youtube.css'

type Props = {
  unitCode: string
  unitName: string
  signedIn: boolean
}

/** Unit-specific YouTube discovery. Playback stays embedded in Study Labs. */
export default function StudyLabsYoutube({
  unitCode,
  unitName,
  signedIn,
}: Props) {
  const suggestedQuery = useMemo(
    () => `${unitCode} ${unitName} lecture tutorial`.trim(),
    [unitCode, unitName],
  )

  const [query, setQuery] = useState(suggestedQuery)
  const [videos, setVideos] = useState<YtVideo[]>([])
  const [selected, setSelected] = useState<YtVideo | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setQuery(suggestedQuery)
    setVideos([])
    setSelected(null)
    setError('')
  }, [suggestedQuery])

  async function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()

    const q = query.trim()

    if (q.length < 2) {
      setError('Enter at least 2 characters to search.')
      return
    }

    if (q.length > 80) {
      setError('Keep your search to 80 characters or fewer.')
      return
    }

    setBusy(true)
    setError('')
    setSelected(null)

    try {
      const result = await labsApi.ytSearch(q)
      const foundVideos = Array.isArray(result) ? result : []

      setVideos(foundVideos)

      if (foundVideos.length === 0) {
        setError(
          'No embeddable videos found. Try a shorter or different search.',
        )
      }
    } catch (err) {
      setVideos([])
      setError(
        err instanceof Error
          ? err.message
          : 'Could not search videos. Please try again.',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="sly-wrap"
      aria-label="YouTube learning videos"
    >
      <div className="sly-heading">
        <div>
          <span className="sly-kicker">
            <Video size={15} />
            VIDEO LEARNING
          </span>

          <h2>Watch videos for this unit</h2>

          <p>
            Search for lectures, tutorials and revision lessons.
            Videos play here in Study Labs.
          </p>
        </div>
      </div>

      {!signedIn ? (
        <p className="sly-notice">
          Sign in to search for unit videos.
        </p>
      ) : (
        <>
          <form
            className="sly-search"
            onSubmit={(e) => void search(e)}
          >
            <input
              aria-label="Search unit videos"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={80}
              placeholder="Search lectures or tutorials"
            />

            <button
              type="submit"
              disabled={busy || query.trim().length < 2}
            >
              {busy ? (
                <LoaderCircle
                  className="sly-spin"
                  size={16}
                />
              ) : (
                <Search size={16} />
              )}

              {busy ? 'Searching' : 'Search videos'}
            </button>
          </form>

          {error && (
            <p className="sly-message" role="status">
              {error}
            </p>
          )}

          {selected && (
            <div
              className="sly-player"
              key={selected.videoId}
            >
              <div className="sly-frame">
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(selected.videoId)}?autoplay=1&rel=0`}
                  title={selected.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                />
              </div>

              <strong>{selected.title}</strong>
              <small>{selected.channel}</small>
            </div>
          )}

          {videos.length > 0 && (
            <div className="sly-results">
              {videos.map((video) => (
                <button
                  type="button"
                  className={`sly-video${
                    selected?.videoId === video.videoId
                      ? ' active'
                      : ''
                  }`}
                  key={video.videoId}
                  onClick={() => setSelected(video)}
                >
                  <span className="sly-thumb">
                    {video.thumbnail ? (
                      <img
                        src={video.thumbnail}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <PlayCircle size={26} />
                    )}

                    <span>
                      <PlayCircle size={22} />
                    </span>
                  </span>

                  <span className="sly-video-copy">
                    <strong>{video.title}</strong>

                    <small>
                      {video.channel}
                      {video.publishedAt
                        ? ` · ${video.publishedAt}`
                        : ''}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}

          <small className="sly-footnote">
            Playback availability depends on the video owner's
            embedding settings. YouTube usage limits apply to new
            searches; cached searches do not use additional quota.
          </small>
        </>
      )}
    </section>
  )
}
