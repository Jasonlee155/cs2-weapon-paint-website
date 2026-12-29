import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/I18nProvider'
import { itemName, itemProps } from '../lib/itemDisplay'
import labels from '../lib/itemLabels.json' with { type: 'json' }
import '../styles/SkinShowcase.css'

const FEATURED = labels.featured.map(skin => ({
  ...skin,
  remote: `https://raw.githubusercontent.com/Nereziel/cs2-WeaponPaints/main/website/img/skins/${skin.weapon}-${skin.paint}.png`,
}))
const INTERVAL_MS = 4200

export default function SkinShowcase() {
  const { t, locale } = useI18n()
  const [index, setIndex] = useState(0)
  const [ready, setReady] = useState(() => new Set([0]))

  useEffect(() => {
    FEATURED.forEach((skin, i) => {
      const img = new Image()
      const markReady = () => {
        setReady((prev) => {
          if (prev.has(i)) return prev
          const next = new Set(prev)
          next.add(i)
          return next
        })
      }
      img.onload = markReady
      img.onerror = () => {
        if (img.src !== skin.remote) img.src = skin.remote
        else markReady()
      }
      img.src = skin.image
    })
  }, [])

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) return undefined
    const id = setInterval(() => {
      setIndex((current) => {
        for (let step = 1; step <= FEATURED.length; step += 1) {
          const next = (current + step) % FEATURED.length
          if (ready.has(next)) return next
        }
        return current
      })
    }, INTERVAL_MS)
    return () => clearInterval(id)
  }, [ready])

  const selectSkin = (next) => {
    if (ready.has(next)) setIndex(next)
  }

  return (
    <div className="skin-showcase" aria-label={t.skinShowcaseLabel}>
      <div className="skin-showcase__stage">
        <span className="skin-showcase__glow" aria-hidden="true" />
        {FEATURED.map((skin, i) => {
          const active = i === index && ready.has(i)
          return (
            <div
              key={skin.image}
              className={active ? 'skin-showcase__slide is-active' : 'skin-showcase__slide'}
              aria-hidden={!active}
            >
              <img
                className="skin-showcase__img"
                src={skin.image}
                alt={active ? itemName(skin, locale) : ''}
                draggable={false}
                loading={i === 0 ? 'eager' : 'lazy'}
                onError={(event) => {
                  const image = event.currentTarget
                  if (!image.dataset.wpFallback && skin.remote && image.src !== skin.remote) {
                    image.dataset.wpFallback = '1'
                    image.src = skin.remote
                  }
                }}
              />
            </div>
          )
        })}
        <div className="skin-showcase__floor" aria-hidden="true" />
      </div>

      <div className="skin-showcase__meta">
        <div className="skin-showcase__caption">
          {FEATURED.map((skin, i) => (
            <strong
              key={skin.image}
              {...itemProps(skin, locale)}
              className={i === index ? 'skin-showcase__name is-active' : 'skin-showcase__name'}
              aria-hidden={i !== index}
            >
              {itemName(skin, locale)}
            </strong>
          ))}
        </div>
        <div className="skin-showcase__selector" role="group" aria-label={t.skinShowcaseLabel}>
          {FEATURED.map((skin, i) => (
            <button
              key={skin.image}
              type="button"
              className={i === index ? 'skin-showcase__thumb is-active' : 'skin-showcase__thumb'}
              aria-label={itemName(skin, locale)}
              {...itemProps(skin, locale)}
              aria-current={i === index ? 'true' : undefined}
              disabled={!ready.has(i)}
              onClick={() => selectSkin(i)}
            >
              <img src={skin.image} alt="" draggable={false} onError={(event) => {
                const image = event.currentTarget
                if (!image.dataset.wpFallback && skin.remote && image.src !== skin.remote) {
                  image.dataset.wpFallback = '1'
                  image.src = skin.remote
                }
              }} />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
