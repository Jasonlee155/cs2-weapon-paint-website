import { useCallback, useEffect, useMemo, useState } from 'react'
import { postApi, invalidateApiCache } from '../lib/postApi'
import { askConfirm, getConfirmState } from '../lib/dialogs'
import { fetchCatalog } from '../lib/dataCache'
import { useCatalog } from './useCatalog'
import { buildTeamLoadout, resolveCardSkinName, skinIsCustomized } from '../lib/loadoutBuild'
import { itemProps } from '../lib/itemDisplay'
import { getWeaponLabel } from '../lib/weaponDisplay'
import { useI18n } from '../i18n/I18nProvider'
import '../styles/FullLoadoutModal.css'

function TeamSection({
  teamKey,
  label,
  items,
  busy,
  onResetTeam,
  onResetSkin,
}) {
  const { t, locale } = useI18n()
  return (
    <section
      className={
        teamKey === 'CT'
          ? 'full-loadout__team full-loadout__team--ct'
          : 'full-loadout__team full-loadout__team--t'
      }
    >
      <header className="full-loadout__team-head">
        <div>
          <span className="full-loadout__team-eyebrow">{label}</span>
          <h3 className="full-loadout__team-title">
            {t.fullLoadoutTeamTitle.replace('{team}', label)}
          </h3>
          <p className="full-loadout__team-count">
            {items.length === 0
              ? t.fullLoadoutTeamEmpty
              : t.fullLoadoutTeamCount.replace('{count}', String(items.length))}
          </p>
        </div>
        <button
          type="button"
          className="full-loadout__btn full-loadout__btn--danger"
          disabled={busy || items.length === 0}
          onClick={() => onResetTeam(teamKey)}
          title={t.resetTeamSkinsHint}
        >
          {t.resetTeamSkins}
        </button>
      </header>

      {items.length === 0 ? (
        <p className="full-loadout__empty">{t.fullLoadoutTeamEmpty}</p>
      ) : (
        <ul className="full-loadout__grid">
          {items.map(({ weapon, defindex, dbSkin }) => {
            const skinName = resolveCardSkinName(weapon, locale)
            const canResetSkin =
              defindex != null &&
              weapon.type !== 'gloves' &&
              weapon.type !== 'music' &&
              weapon.type !== 'pin' &&
              weapon.type !== 'agent' &&
              (weapon.category !== 'Knife' || skinIsCustomized(dbSkin))

            return (
            <li key={`${teamKey}-${weapon.name}-${defindex ?? 'x'}`} className="full-loadout__card" {...itemProps(weapon.item, locale)}>
              <img
                src={weapon.image}
                alt={getWeaponLabel(weapon.name, locale)}
                className="full-loadout__img"
                draggable={false}
                loading="lazy"
              />
              <div className="full-loadout__meta">
                <strong>
                  {getWeaponLabel(weapon.name, locale)}
                  {(weapon.type === 'music' || weapon.type === 'pin') && (
                    <span className="wp-beta-badge wp-beta-badge--inline">{t.betaBadge}</span>
                  )}
                </strong>
                {skinName ? <em>{skinName}</em> : null}
              </div>
              {canResetSkin && (
                <button
                  type="button"
                  className="full-loadout__btn full-loadout__btn--ghost"
                  disabled={busy}
                  onClick={() => onResetSkin(teamKey, defindex)}
                >
                  {t.resetSkin}
                </button>
              )}
              {weapon.type === 'gloves' && Number(weapon.paint) > 0 && (
                <span className="full-loadout__note">{t.fullLoadoutGlovesNote}</span>
              )}
              {(weapon.type === 'music' || weapon.type === 'pin') && (
                <span className="full-loadout__note">{t.fullLoadoutMusicPinNote}</span>
              )}
              {weapon.category === 'Knife' && !canResetSkin && (
                <span className="full-loadout__note">{t.fullLoadoutKnifeNote}</span>
              )}
            </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export default function FullLoadoutModal({ open, onClose, onChanged }) {
  const { t } = useI18n()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [weaponsBase, boot] = await Promise.all([
        fetchCatalog('/weapons.json'),
        postApi('skins.php', { action: 'bootstrap_both', team: 'T' }, { ttlMs: 3000 }),
      ])
      setData({ weaponsBase, boot })
    } catch (err) {
      setError(err.message || String(err))
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [])

  const boot = data?.boot
  const skinMap = useCatalog('/data/skins_en.json', Boolean(boot?.t?.skins?.length || boot?.ct?.skins?.length))
  const glovesJson = useCatalog('/data/gloves_en.json', Boolean(boot?.gloves?.gloves_models?.length))
  const musicJson = useCatalog('/data/music_en.json', Number(boot?.t?.music_id) > 0 || Number(boot?.ct?.music_id) > 0)
  const pinsJson = useCatalog('/data/collectibles_en.json', Number(boot?.t?.pin_id) > 0 || Number(boot?.ct?.pin_id) > 0)
  const agentsJson = useCatalog('/data/agents_en.json', Boolean(boot?.agents?.agent_t || boot?.agents?.agent_ct))

  const [itemsT, itemsCT] = useMemo(() => {
    if (!data) return [[], []]
    return ['T', 'CT'].map((team) => {
      const key = team.toLowerCase()
      const row = boot[key]
      return buildTeamLoadout({
        weaponsBase: data.weaponsBase,
        skinsRows: Array.isArray(row?.skins) ? row.skins : [],
        skinMap,
        glovesJson,
        glovesData: boot.gloves,
        knifeEquipped: row?.knife,
        team,
        musicJson,
        pinsJson,
        musicId: row?.music_id,
        pinId: row?.pin_id,
        agentModel: boot.agents?.[`agent_${key}`],
        agentsJson,
      })
    })
  }, [data, boot, skinMap, glovesJson, musicJson, pinsJson, agentsJson])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (getConfirmState()) return
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  const handleResetTeam = async (teamKey) => {
    const label = teamKey === 'CT' ? t.teamCtShort : t.teamTShort
    const ok = await askConfirm({
      title: t.resetTeamSkins,
      message: t.resetTeamSkinsConfirm.replace('{team}', label),
      confirmLabel: t.resetTeamSkins,
      cancelLabel: t.cancel,
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      await postApi('skins.php', { action: 'reset_team', team: teamKey })
      invalidateApiCache('skins.php')
      await load()
      onChanged?.()
    } catch (err) {
      console.error(err)
      setError(err.message || String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleResetBoth = async () => {
    const ok = await askConfirm({
      title: t.resetBothTeams,
      message: t.resetBothTeamsConfirm,
      confirmLabel: t.resetBothTeams,
      cancelLabel: t.cancel,
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      await postApi('skins.php', { action: 'reset_both', team: 'T' })
      invalidateApiCache('skins.php')
      await load()
      onChanged?.()
    } catch (err) {
      console.error(err)
      setError(err.message || String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleResetSkin = async (teamKey, defindex) => {
    const ok = await askConfirm({
      title: t.resetSkin,
      message: t.resetSkinConfirm,
      confirmLabel: t.resetSkin,
      cancelLabel: t.cancel,
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      await postApi('skins.php', {
        action: 'reset',
        team: teamKey,
        weapon_defindex: String(defindex),
      })
      invalidateApiCache('skins.php')
      await load()
      onChanged?.()
    } catch (err) {
      console.error(err)
      setError(err.message || String(err))
    } finally {
      setBusy(false)
    }
  }

  const total = itemsT.length + itemsCT.length

  return (
    <div className="full-loadout" role="dialog" aria-modal="true" aria-label={t.fullLoadoutTitle}>
      <button type="button" className="full-loadout__backdrop" aria-label={t.close} onClick={onClose} />
      <div className="full-loadout__panel">
        <header className="full-loadout__head">
          <div>
            <p className="full-loadout__eyebrow">{t.fullLoadoutEyebrow}</p>
            <h2 className="full-loadout__title">{t.fullLoadoutTitle}</h2>
            <p className="full-loadout__hint">{t.fullLoadoutHint}</p>
          </div>
          <div className="full-loadout__head-actions">
            <button
              type="button"
              className="full-loadout__btn full-loadout__btn--danger-strong"
              disabled={busy || loading || total === 0}
              onClick={handleResetBoth}
              title={t.resetBothTeamsHint}
            >
              {t.resetBothTeams}
            </button>
            <button type="button" className="full-loadout__btn" onClick={onClose}>
              {t.close}
            </button>
          </div>
        </header>

        {error && <p className="full-loadout__error">{error}</p>}
        {loading ? (
          <p className="full-loadout__loading">{t.fullLoadoutLoading}</p>
        ) : (
          <div className="full-loadout__body">
            <TeamSection
              teamKey="T"
              label={t.teamTShort}
              items={itemsT}
              busy={busy}
              onResetTeam={handleResetTeam}
              onResetSkin={handleResetSkin}
            />
            <TeamSection
              teamKey="CT"
              label={t.teamCtShort}
              items={itemsCT}
              busy={busy}
              onResetTeam={handleResetTeam}
              onResetSkin={handleResetSkin}
            />
          </div>
        )}
      </div>
    </div>
  )
}
