import { useCallback, useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../i18n/I18nProvider'
import Weapon3DPreview from './Weapon3DPreview'

const TOUR_STEPS = ['rotate', 'pan', 'zoomIn', 'zoomOut', 'done']

export default function Weapon3DTour({ onClose, ...previewProps }) {
  const { t } = useI18n()
  const titleId = useId()
  const [stepIndex, setStepIndex] = useState(0)
  const step = TOUR_STEPS[stepIndex]

  const handleStepDone = useCallback((doneStep) => {
    setStepIndex((s) => {
      const idx = TOUR_STEPS.indexOf(doneStep)
      if (idx >= 0 && idx === s) {
        return Math.min(s + 1, TOUR_STEPS.length - 1)
      }
      return s
    })
  }, [])

  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const stepCopy = {
    rotate: {
      title: t.preview3dTourRotateTitle,
      body: t.preview3dTourRotateBody,
      hint: t.preview3dTourRotateHint,
    },
    pan: {
      title: t.preview3dTourPanTitle,
      body: t.preview3dTourPanBody,
      hint: t.preview3dTourPanHint,
    },
    zoomIn: {
      title: t.preview3dTourZoomInTitle,
      body: t.preview3dTourZoomInBody,
      hint: t.preview3dTourZoomInHint,
    },
    zoomOut: {
      title: t.preview3dTourZoomOutTitle,
      body: t.preview3dTourZoomOutBody,
      hint: t.preview3dTourZoomOutHint,
    },
    done: {
      title: t.preview3dTourDoneTitle,
      body: t.preview3dTourDoneBody,
      hint: t.preview3dTourDoneHint,
    },
  }[step]

  const progressDone = step === 'done' ? TOUR_STEPS.length : stepIndex

  return createPortal(
    <div className="weapon-3d-tour" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="weapon-3d-tour__backdrop" />
      <div className="weapon-3d-tour__shell">
        <header className="weapon-3d-tour__head">
          <div>
            <p className="weapon-3d-tour__kicker">
              {t.preview3dTourKicker}
              <span className="wp-beta-badge wp-beta-badge--inline">{t.betaBadge}</span>
            </p>
            <h2 id={titleId} className="weapon-3d-tour__title">
              {previewProps.skinLabel || t.preview3dHelpTitle}
            </h2>
          </div>
          <button type="button" className="weapon-3d-tour__close" onClick={onClose}>
            {t.preview3dTourClose}
          </button>
        </header>

        <div className="weapon-3d-tour__stage">
          <Weapon3DPreview
            {...previewProps}
            variant="tour"
            tourStep={step === 'done' ? null : step}
            onTourStepDone={handleStepDone}
          />
        </div>

        <footer className="weapon-3d-tour__coach">
          <div className="weapon-3d-tour__progress" aria-hidden>
            {TOUR_STEPS.map((id, i) => (
              <span
                key={id}
                className={
                  i < progressDone
                    ? 'weapon-3d-tour__dot is-done'
                    : i === stepIndex
                      ? 'weapon-3d-tour__dot is-active'
                      : 'weapon-3d-tour__dot'
                }
              />
            ))}
          </div>
          <p className="weapon-3d-tour__step-title">{stepCopy.title}</p>
          <p className="weapon-3d-tour__step-body">{stepCopy.body}</p>
          <p className="weapon-3d-tour__step-hint">{stepCopy.hint}</p>
          {step === 'done' ? (
            <button type="button" className="weapon-3d-tour__cta" onClick={onClose}>
              {t.preview3dTourFinish}
            </button>
          ) : (
            <p className="weapon-3d-tour__waiting">{t.preview3dTourWaiting}</p>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  )
}
