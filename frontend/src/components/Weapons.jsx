import { lazy, Suspense, useState, useEffect, useMemo } from 'react';
import './../styles/Weapons.css';
import { useCatalog } from './useCatalog';
import { apiUrl } from '../lib/api';
import { postApi, invalidateApiCache } from '../lib/postApi'
import { askConfirm } from '../lib/dialogs';
import { useI18n } from '../i18n/I18nProvider';
import {
  fetchCatalog,
  preloadImagesIdle,
} from '../lib/dataCache';
import {
  buildTeamWeapons,
  knifeMatches,
  resolveCardSkinName,
  selectLoadoutWeapons,
  toWeaponKnifeId,
} from '../lib/loadoutBuild';
import {
  CATEGORY_THUMB,
  getWeaponLabel,
  getWeaponSubtitle,
  resolveWeaponDefindex,
  sortCategories,
} from '../lib/weaponDisplay';
import { parseStickerString, serializeSticker, STICKER_SLOT_COUNT } from '../lib/stickerFormat';

const WeaponCustomizer = lazy(() => import('./WeaponCustomiser'));
const FullLoadoutModal = lazy(() => import('./FullLoadoutModal'));

const CATEGORY_I18N = {
  Loadout: 'catLoadout',
  Rifle: 'catRifle',
  Sniper: 'catSniper',
  PM: 'catPM',
  Shotgun: 'catShotgun',
  'Machine Gun': 'catMachineGun',
  Pistol: 'catPistol',
  Knife: 'catKnife',
  Other: 'catOther',
};

function normalizeKnifeKey(name) {
  return String(name || '')
    .replace(/^weapon_/, '')
    .toLowerCase();
}

function addonId(val) {
  const id = Number.parseInt(val, 10);
  return id > 0 ? id : null;
}

function useAddonIndex(url, enabled) {
  const rows = useCatalog(url, enabled);
  return useMemo(() => {
    const index = new Map();
    for (const row of rows) index.set(Number(row.id), row);
    return index;
  }, [rows]);
}

/**
 * Visual extras for weapon cards: sticker/keychain images, ST, nametag text.
 * @param {object|null} dbSkin
 * @param {Map<number, {id:number,name?:string,image?:string}>} stickerById
 * @param {Map<number, {id:number,name?:string,image?:string}>} keychainById
 */
function getWeaponSkinExtras(dbSkin, stickerById, keychainById) {
  if (!dbSkin) {
    return {
      stickers: [],
      keychain: null,
      statTrak: null,
      nametag: null,
      wear: null,
      seed: null,
      hasAny: false,
    };
  }

  const stickers = [0, 1, 2, 3, 4]
    .map((i) => {
      const id = addonId(dbSkin[`weapon_sticker_${i}`]);
      if (id == null) return null;
      const cat = stickerById.get(Number(id));
      return {
        slot: i,
        id,
        name: cat?.name || `#${id}`,
        image: cat?.image || '',
      };
    })
    .filter(Boolean);

  const kcId = addonId(dbSkin.weapon_keychain);
  const kcCat = kcId != null ? keychainById.get(Number(kcId)) : null;
  const keychain =
    kcId != null
      ? {
          id: kcId,
          name: kcCat?.name || `#${kcId}`,
          image: kcCat?.image || '',
        }
      : null;

  const wearNum = Number(dbSkin.weapon_wear);
  const seedNum = Number(dbSkin.weapon_seed);
  // DB default is often ~0.000001 - only show meaningful wear
  const wear =
    Number.isFinite(wearNum) && wearNum >= 0.001
      ? wearNum >= 0.01
        ? wearNum.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
        : wearNum.toFixed(4)
      : null;
  const seed =
    Number.isFinite(seedNum) && seedNum > 0 ? String(Math.round(seedNum)) : null;

  const nametag = dbSkin.weapon_nametag
    ? String(dbSkin.weapon_nametag).trim()
    : null;
  const statTrak =
    Number(dbSkin.weapon_stattrak) === 1
      ? { kills: Number(dbSkin.weapon_stattrak_count) || 0 }
      : null;

  const hasAny = Boolean(
    stickers.length ||
      keychain ||
      statTrak ||
      nametag ||
      wear ||
      seed,
  );

  return { stickers, keychain, statTrak, nametag, wear, seed, hasAny };
}

export default function Weapons({ team, category = 'Rifle', onCategoryChange }) {
  const { t } = useI18n();
  const [weaponsBase, setWeaponsBase] = useState([]);
  const [catalogError, setCatalogError] = useState(null);
  const selectedCategory = category || 'Rifle';
  const setSelectedCategory = (cat) => {
    if (typeof onCategoryChange === 'function') onCategoryChange(cat);
  };
  const [knifeEquipped, setKnifeEquipped] = useState('weapon_knife');
  const [selectedWeapon, setSelectedWeapon] = useState(null);
  const [dbSkins, setDbSkins] = useState([]);
  const [equipment, setEquipment] = useState(null);
  const [dbError, setDbError] = useState(null);
  const [dbBubbleOpen, setDbBubbleOpen] = useState(true);
  const [fullLoadoutOpen, setFullLoadoutOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const refreshWeapons = () => setReloadTick((n) => n + 1);

  // Base cards and the player's loadout are independent network requests.
  useEffect(() => {
    let cancelled = false;
    fetchCatalog('/weapons.json').then(
      (rows) => { if (!cancelled) setWeaponsBase(rows); },
      (error) => { if (!cancelled) setCatalogError(error.message); },
    );
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setDbError(null);
    setDbBubbleOpen(true);
    postApi('skins.php', { action: 'bootstrap', team }, { ttlMs: 4000 }).then(
      (boot) => {
        if (cancelled) return;
        setKnifeEquipped(toWeaponKnifeId(boot.knife));
        setDbSkins(Array.isArray(boot.skins) ? boot.skins : []);
        setEquipment({
          agentModel: team === 'CT' ? boot.agents?.agent_ct : boot.agents?.agent_t,
          glovesData: boot.gloves,
          musicId: boot.music_id,
          pinId: boot.pin_id,
        });
      },
      (error) => { if (!cancelled) setDbError(error.message); },
    );
    return () => { cancelled = true; };
  }, [team, reloadTick]);

  const skinMap = useCatalog('/data/skins_en.json', dbSkins.length > 0);
  const agentsJson = useCatalog('/data/agents_en.json', Boolean(equipment?.agentModel && equipment.agentModel !== 'null'));
  const glovesJson = useCatalog('/data/gloves_en.json', Boolean(equipment?.glovesData?.gloves_models?.length));
  const musicJson = useCatalog('/data/music_en.json', Number(equipment?.musicId) > 0);
  const pinsJson = useCatalog('/data/collectibles_en.json', Number(equipment?.pinId) > 0);
  const weapons = useMemo(() => buildTeamWeapons({
    weaponsBase,
    team,
    skinsRows: dbSkins,
    ...equipment,
    skinMap,
    agentsJson,
    glovesJson,
    musicJson,
    pinsJson,
  }), [weaponsBase, team, dbSkins, equipment, skinMap, agentsJson, glovesJson, musicJson, pinsJson]);
  const loadoutWeapons = useMemo(
    () => selectLoadoutWeapons(weapons, knifeEquipped, team),
    [weapons, knifeEquipped, team],
  );
  const filteredByCategory = useMemo(() => selectedCategory === 'Loadout'
    ? loadoutWeapons
    : weapons.filter((w) => w.category === selectedCategory && w.name !== 'knife'),
  [selectedCategory, weapons, loadoutWeapons]);

  useEffect(() => {
    if (!filteredByCategory.length || selectedWeapon) return;
    return preloadImagesIdle(filteredByCategory.map((w) => w.image), { limit: 24, concurrency: 6 });
  }, [filteredByCategory, selectedWeapon]);

  // Missing artwork must not hide equipped slots or block any other catalog.
  const stickerById = useAddonIndex('/data/stickers_en.json', filteredByCategory.some(({ dbSkin }) =>
    dbSkin && [0, 1, 2, 3, 4].some((i) => addonId(dbSkin[`weapon_sticker_${i}`])),
  ));
  const keychainById = useAddonIndex('/data/keychains_en.json', filteredByCategory.some(({ dbSkin }) =>
    dbSkin && addonId(dbSkin.weapon_keychain),
  ));
  const extrasByWeapon = useMemo(() => {
    const extras = new Map();
    for (const weapon of filteredByCategory) {
      extras.set(weapon, getWeaponSkinExtras(weapon.dbSkin, stickerById, keychainById));
    }
    return extras;
  }, [filteredByCategory, stickerById, keychainById]);
  const needsEqualHeights = filteredByCategory.some((w) => extrasByWeapon.get(w).hasAny);

  const categoryCounts = {};
  for (const weapon of weapons) {
    if (weapon.name === 'knife') continue;
    categoryCounts[weapon.category] = (categoryCounts[weapon.category] || 0) + 1;
  }
  const weaponCategories = sortCategories(Object.keys(categoryCounts));
  const categoryLabel = (cat) => t[CATEGORY_I18N[cat]] || cat;

  // Stable collage of up to 4 skin images from current loadout
  const loadoutCollage = (() => {
    const unique = [];
    const seen = new Set();
    for (const w of loadoutWeapons) {
      if (!w.image || seen.has(w.image)) continue;
      seen.add(w.image);
      unique.push(w.image);
    }
    if (unique.length <= 4) return unique;
    let seed = loadoutWeapons.length * 2654435761;
    for (let i = 0; i < team.length; i++) seed = (seed + team.charCodeAt(i) * (i + 1)) >>> 0;
    const arr = [...unique];
    for (let i = arr.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const j = seed % (i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr.slice(0, 4);
  })();

  const equippedForCurrentTeam = (knifeWeapon) =>
    knifeMatches(knifeEquipped, knifeWeapon.name);

  const knifeKey = normalizeKnifeKey(knifeEquipped);
  const hasSpecialKnife = Boolean(knifeKey) && knifeKey !== 'knife';
  const equippedKnifeCard = hasSpecialKnife
    ? weapons.find(
        (w) =>
          w.category === 'Knife' &&
          w.name !== 'knife' &&
          knifeMatches(knifeEquipped, w.name),
      )
    : null;
  const teamLabel = team === 'CT' ? t.teamCtShort : t.teamTShort;

  const setKnifeForCurrentTeam = async (knifeWeapon, enabled) => {
    const knifeName = enabled
      ? toWeaponKnifeId(knifeWeapon?.name || knifeWeapon)
      : 'weapon_knife';
    setKnifeEquipped(knifeName);
    try {
      const res = await postApi('knife.php', {
        action: 'set',
        team,
        knife: knifeName,
      });
      if (res?.error || res?.errorDB) {
        throw new Error(res.error || res.errorDB);
      }
      // Confirm what DB stored (plugin format)
      if (res?.knife) {
        setKnifeEquipped(toWeaponKnifeId(res.knife));
      }
      invalidateApiCache('skins.php');
      return true;
    } catch (err) {
      console.error('Error saving knife:', err);
      return false;
    }
  };

const handleWeaponClick = (weapon) => {
  const weaponSkin = weapon.dbSkin;
  if (weapon.type === 'agent') {
    setSelectedWeapon({ ...weapon, agent_name: weapon.paintLabel });
    return;
  }
  // No DB row yet = first paint for this weapon/team (normal for knives)
  if (!weaponSkin) {
    setSelectedWeapon(weapon);
    return;
  }

  // keychain format id;x;y;z;seed (plugin)
  const parseKeychain = (val) => {
    if (!val || val === '0;0;0;0;0') {
      return { id: '', offsetX: 0, offsetY: 0, offsetZ: 0, seed: 0 };
    }
    const parts = String(val).split(';');
    return {
      id: parts[0] && parts[0] !== '0' ? parts[0] : '',
      offsetX: Number(parts[1]) || 0,
      offsetY: Number(parts[2]) || 0,
      offsetZ: Number(parts[3]) || 0,
      seed: Number(parts[4]) || 0,
    };
  };

  const keychainData = parseKeychain(weaponSkin.weapon_keychain);

  setSelectedWeapon({
    ...weapon,
    savedPaint: weaponSkin.weapon_paint_id,
    savedWear: weaponSkin.weapon_wear,
    savedSeed: weaponSkin.weapon_seed,
    savedNametag: weaponSkin.weapon_nametag,
    savedStatTrakEnabled: Number(weaponSkin.weapon_stattrak) === 1,
    savedStatTrakKills: Number(weaponSkin.weapon_stattrak_count) || 0,

    savedKeychainId: keychainData.id,
    savedKeychainOffsetX: keychainData.offsetX,
    savedKeychainOffsetY: keychainData.offsetY,
    savedKeychainOffsetZ: keychainData.offsetZ,
    savedKeychainSeed: keychainData.seed,

    savedStickers: [
      parseStickerString(weaponSkin.weapon_sticker_0),
      parseStickerString(weaponSkin.weapon_sticker_1),
      parseStickerString(weaponSkin.weapon_sticker_2),
      parseStickerString(weaponSkin.weapon_sticker_3),
      parseStickerString(weaponSkin.weapon_sticker_4),
    ]
  });
};

const handleSaveAgent = async (data) => {
  const params = new URLSearchParams();
  console.log('Saving agent data:', data);
  params.append('action', 'agent_save');
  params.append('team', team); // '2' lub '3'
  params.append('agent_model', data.model);
  params.append('agent_team', data.team);
  try{
    const res = await fetch(`${apiUrl('skins.php')}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      credentials: 'include',
      body: params
    });

    const result = await res.json();
    console.log('Saved agent:', result);
  } catch (err) {
    console.error('Error saving agent:', err);
  }
}
const handleSaveGloves = async (data) => {
  const params = new URLSearchParams();
  params.append('action', 'gloves_save');
  params.append('team', team); // 'CT' lub 'T'
  params.append('weapon_defindex', data.defindex);
  params.append('paint', data.paint);
  params.append('wear', data.wear);
  params.append('seed', data.seed);
  try{
    const res = await fetch(`${apiUrl('skins.php')}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      credentials: 'include',
      body: params
    });

    const result = await res.json();
    console.log('Saved gloves:', result);
  } catch (err) {
    console.error('Error saving gloves:', err);
  }

};

const handleSaveMusic = async (data) => {
  try {
    const mid = Number(data.music_id) || 0;
    await postApi('skins.php', {
      action: 'music_save',
      team,
      music_id: mid,
      both_teams: data.both_teams ? '1' : '0',
    });
    invalidateApiCache();
  } catch (err) {
    console.error('Error saving music:', err);
  }
};

const handleSavePin = async (data) => {
  try {
    const pid = Number(data.pin_id) || 0;
    await postApi('skins.php', {
      action: 'pin_save',
      team,
      pin_id: pid,
      both_teams: data.both_teams ? '1' : '0',
    });
    invalidateApiCache();
  } catch (err) {
    console.error('Error saving pin:', err);
  }
};

const handleSaveWeapon = async (data) => {
  const params = new URLSearchParams();
  const defindex = Number(data.weapon_defindex);
  if (!Number.isFinite(defindex) || defindex <= 0) {
    throw new Error('Invalid weapon_defindex');
  }
  params.append('action', 'save');
  params.append('team', team); // 'CT' lub 'T'
  params.append('weapon_defindex', String(defindex));
  params.append('paint', data.paint);
  params.append('wear', data.wear);
  params.append('seed', data.seed);
  params.append('nametag', data.nametag ?? '');
  const stOn = data.statTrak !== null && data.statTrak !== undefined;
  params.append('stattrak', stOn ? '1' : '0');
  params.append('stattrak_count', stOn ? String(data.statTrak) : '0');
  params.append('keychainId', data.keychainId ?? '0');
  params.append('offsetX', data.offsetX || 0);
  params.append('offsetY', data.offsetY || 0);
  params.append('offsetZ', data.offsetZ || 0);
  params.append('keychainSeed', data.keychainSeed || 0);
  for (let i = 0; i < STICKER_SLOT_COUNT; i++) {
    const slot = data.stickers?.[i];
    params.append(
      `weapon_sticker_${i}`,
      typeof slot === 'string' ? slot : serializeSticker(slot),
    );
  }

  const res = await fetch(`${apiUrl('skins.php')}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    credentials: 'include',
    body: params
  });

  const result = await res.json().catch(() => ({}));
  if (!res.ok || result.error || result.errorDB) {
    throw new Error(result.error || result.errorDB || `Save failed (${res.status})`);
  }
  invalidateApiCache('skins.php');
  return result;
};

  const handleResetWeapon = async (data) => {
    const defindex = Number(data.weapon_defindex);
    setSelectedWeapon(null);
    try {
      await postApi('skins.php', {
        action: 'reset',
        team,
        weapon_defindex: String(defindex),
      });
      invalidateApiCache('skins.php');
      setDbSkins((prev) =>
        prev.filter((s) => Number(s.weapon_defindex) !== defindex),
      );
    } catch (err) {
      console.error('Error resetting skin:', err);
    }
  };

  const handleResetTeamSkins = async () => {
    const teamLabel = team === 'CT' ? t.teamCtShort : t.teamTShort;
    const ok = await askConfirm({
      title: t.resetTeamSkins,
      message: t.resetTeamSkinsConfirm.replace('{team}', teamLabel),
      confirmLabel: t.resetTeamSkins,
      cancelLabel: t.cancel,
      danger: true,
    });
    if (!ok) return;
    try {
      await postApi('skins.php', { action: 'reset_team', team });
      invalidateApiCache('skins.php');
      setDbSkins([]);
      setKnifeEquipped('weapon_knife');
      setEquipment(null);
      refreshWeapons();
    } catch (err) {
      console.error('Error resetting team skins:', err);
    }
  };


  return (
  <div className="weapons-section">
    {dbError && dbBubbleOpen && (
      <div className="db-bubble" role="alert">
        <div className="db-bubble__icon" aria-hidden="true">!</div>
        <div className="db-bubble__body">
          <strong className="db-bubble__title">{t.dbBubbleTitle}</strong>
          <p className="db-bubble__text">{t.dbBubbleBody}</p>
          <p className="db-bubble__detail">{dbError}</p>
        </div>
        <button
          type="button"
          className="db-bubble__close"
          onClick={() => setDbBubbleOpen(false)}
          aria-label={t.dbBubbleDismiss}
        >
          ×
        </button>
      </div>
    )}
    {catalogError ? (
      <p className="weapons-loading" role="alert">{catalogError}</p>
    ) : weaponsBase.length === 0 && (
      <p className="weapons-loading">{t.weaponsLoading}</p>
    )}
    <Suspense fallback={<p className="weapons-loading">{t.weaponsLoading}</p>}>
    {!selectedWeapon ? (
      <>
        <header className="weapons-toolbar">
          <div className="weapons-toolbar__copy">
            <p className="weapons-toolbar__eyebrow">{t.weaponsPickCategory}</p>
            <h2 className="weapons-toolbar__title">{categoryLabel(selectedCategory)}</h2>
            {selectedCategory === 'Other' && (
              <p className="weapons-toolbar__hint">{t.otherCategoryHint}</p>
            )}
          </div>
          <div className="weapons-toolbar__actions">
            {selectedCategory === 'Loadout' && (
              <button
                type="button"
                className="weapons-reset-team"
                onClick={handleResetTeamSkins}
                title={t.resetTeamSkinsHint}
              >
                {t.resetTeamSkins}
              </button>
            )}
          </div>
        </header>

        <div className="loadout-category-slot">
          <button
            type="button"
            role="tab"
            aria-selected={selectedCategory === 'Loadout'}
            className={
              selectedCategory === 'Loadout'
                ? 'category-button category-button--loadout is-active'
                : 'category-button category-button--loadout'
            }
            onClick={() => setSelectedCategory('Loadout')}
          >
            <span
              className={
                loadoutCollage.length >= 3
                  ? 'category-button__collage category-button__collage--grid'
                  : 'category-button__collage category-button__collage--row'
              }
              aria-hidden
            >
              {loadoutCollage.map((src) => (
                <img key={src} src={src} alt="" draggable={false} loading="lazy" />
              ))}
            </span>
            <span className="category-button__text">
              <strong title={categoryLabel('Loadout')}>{categoryLabel('Loadout')}</strong>
              <em>{loadoutWeapons.length}</em>
            </span>
          </button>
          <p className="loadout-category-slot__hint">{t.loadoutCategoryHint}</p>
        </div>

        <div className="weapon-categories" role="tablist" aria-label={t.weaponsPickCategory}>
          {weaponCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={cat === selectedCategory}
              className={
                cat === selectedCategory
                  ? `category-button category-button--${cat.toLowerCase().replace(/\s+/g, '-')} is-active`
                  : `category-button category-button--${cat.toLowerCase().replace(/\s+/g, '-')}`
              }
              onClick={() => setSelectedCategory(cat)}
            >
              <span className="category-button__thumb" aria-hidden>
                <img
                  src={CATEGORY_THUMB[cat] || '/weapons/weapon_ak47.png'}
                  alt=""
                  draggable={false}
                />
              </span>
              <span className="category-button__text">
                <strong title={categoryLabel(cat)}>{categoryLabel(cat)}</strong>
                <em>{categoryCounts[cat] || 0}</em>
              </span>
            </button>
          ))}
        </div>

       
      {selectedCategory === 'Knife' && (
        <div
          className={
            team === 'CT'
              ? 'knife-status knife-status--ct'
              : 'knife-status knife-status--t'
          }
          role="status"
        >
          {equippedKnifeCard ? (
            <>
              <span className="knife-status__eyebrow">
                {t.knifeSelectedEyebrow.replace('{team}', teamLabel)}
              </span>
              <strong className="knife-status__name">
                {getWeaponLabel(equippedKnifeCard.name)}
              </strong>
              <span className="knife-status__hint">{t.knifeEquipHint}</span>
            </>
          ) : (
            <>
              <span className="knife-status__eyebrow">
                {t.knifeSelectEyebrow.replace('{team}', teamLabel)}
              </span>
              <strong className="knife-status__name knife-status__name--empty">
                {t.knifeSelectEmpty}
              </strong>
              <span className="knife-status__hint">{t.knifeEquipHint}</span>
            </>
          )}
        </div>
      )}

      {selectedCategory === 'Loadout' && (
        <div
          className={
            team === 'CT'
              ? 'loadout-status loadout-status--ct'
              : 'loadout-status loadout-status--t'
          }
          role="status"
        >
          <span className="loadout-status__eyebrow">
            {t.loadoutActiveEyebrow.replace('{team}', teamLabel)}
          </span>
          <strong className="loadout-status__title">{t.catLoadout}</strong>
          <span className="loadout-status__hint">
            {loadoutWeapons.length > 0 ? t.loadoutActiveHint : t.loadoutActiveEmpty}
          </span>
        </div>
      )}

        <p className="weapons-grid-label">
          {selectedCategory === 'Loadout' ? t.weaponsPickLoadout : t.weaponsPickWeapon}
        </p>
        <div
          className={
            needsEqualHeights ? 'weapons-grid weapons-grid--equalize' : 'weapons-grid'
          }
        >
          {filteredByCategory.map((weapon, index) => {
            const weaponId = resolveWeaponDefindex(weapon) ?? `fake-${index}`;
            const isKnifeCard = weapon.category === 'Knife';
            const onCurrent = isKnifeCard && equippedForCurrentTeam(weapon);
            const extras = extrasByWeapon.get(weapon);
            const skinName = resolveCardSkinName(weapon);

            return (
              <div
                key={weaponId}
                className={
                  isKnifeCard && onCurrent
                    ? 'weapon-card-shell is-knife-equipped'
                    : 'weapon-card-shell'
                }
              >
                <button
                  type="button"
                  className="weapon-card"
                  disabled={!equipment && !dbError}
                  onClick={() => handleWeaponClick(weapon)}
                >
                  <span className="weapon-card__glow" aria-hidden />
                  <img src={weapon.image} alt={getWeaponLabel(weapon.name)} className="weapon-img" draggable={false} />
                  <span
                    className={
                      extras.hasAny
                        ? 'weapon-card__extras'
                        : 'weapon-card__extras weapon-card__extras--empty'
                    }
                    aria-hidden
                  >
                      {extras.statTrak && (
                        <span className="weapon-card__chip weapon-card__chip--st" title="StatTrak">
                          ST
                          {extras.statTrak.kills > 0 ? (
                            <em>{extras.statTrak.kills}</em>
                          ) : null}
                        </span>
                      )}
                      {extras.nametag && (
                        <span
                          className="weapon-card__chip weapon-card__chip--name"
                          title={extras.nametag}
                        >
                          "{extras.nametag}"
                        </span>
                      )}
                      {extras.stickers.length > 0 && (
                        <span className="weapon-card__sticker-row">
                          {extras.stickers.map((st) =>
                            st.image ? (
                              <img
                                key={`st-${st.slot}-${st.id}`}
                                className="weapon-card__addon-img"
                                src={st.image}
                                alt=""
                                title={st.name}
                                loading="lazy"
                                draggable={false}
                              />
                            ) : (
                              <span
                                key={`st-${st.slot}-${st.id}`}
                                className="weapon-card__addon-fallback"
                                title={st.name}
                              >
                                S
                              </span>
                            ),
                          )}
                        </span>
                      )}
                      {extras.keychain && (
                        extras.keychain.image ? (
                          <img
                            className="weapon-card__addon-img weapon-card__addon-img--kc"
                            src={extras.keychain.image}
                            alt=""
                            title={extras.keychain.name}
                            loading="lazy"
                            draggable={false}
                          />
                        ) : (
                          <span
                            className="weapon-card__addon-fallback"
                            title={extras.keychain.name}
                          >
                            KC
                          </span>
                        )
                      )}
                      {(extras.wear || extras.seed) && (
                        <span className="weapon-card__meta-chips">
                          {extras.wear && (
                            <span className="weapon-card__chip weapon-card__chip--dim">
                              W {extras.wear}
                            </span>
                          )}
                          {extras.seed && (
                            <span className="weapon-card__chip weapon-card__chip--dim">
                              Seed {extras.seed}
                            </span>
                          )}
                        </span>
                      )}
                  </span>
                  <span className="weapon-card__meta">
                    <strong className="weapon-name">
                      <span className="weapon-name__text">{getWeaponLabel(weapon.name)}</span>
                      {(weapon.name.includes('music') || weapon.name.includes('pin')) && (
                        <span className="wp-beta-badge wp-beta-badge--inline" title={t.betaFeatureHint}>
                          {t.betaBadge}
                        </span>
                      )}
                    </strong>
                    {skinName ? (
                      <em className="weapon-skin">{skinName}</em>
                    ) : (
                      <em className="weapon-sub">{getWeaponSubtitle(weapon.name)}</em>
                    )}
                  </span>
                </button>
                {isKnifeCard && (
                  <div
                    className="knife-equip"
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      role="switch"
                      disabled={!equipment && !dbError}
                      aria-checked={onCurrent}
                      className={
                        onCurrent
                          ? team === 'CT'
                            ? 'knife-equip__btn knife-equip__btn--ct is-on'
                            : 'knife-equip__btn knife-equip__btn--t is-on'
                          : team === 'CT'
                            ? 'knife-equip__btn knife-equip__btn--ct'
                            : 'knife-equip__btn knife-equip__btn--t'
                      }
                      onClick={() => setKnifeForCurrentTeam(weapon, !onCurrent)}
                    >
                      <span className="knife-equip__track" aria-hidden>
                        <span className="knife-equip__thumb" />
                      </span>
                      <span className="knife-equip__copy">
                        {onCurrent
                          ? t.knifeEquippedForTeam.replace('{team}', teamLabel)
                          : t.knifeUseForTeam.replace('{team}', teamLabel)}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {selectedCategory === 'Loadout' && (
          <div className="full-loadout-cta">
            <button
              type="button"
              className="full-loadout-cta__btn"
              onClick={() => setFullLoadoutOpen(true)}
            >
              {t.fullLoadoutOpen}
            </button>
            <p className="full-loadout-cta__hint">{t.fullLoadoutOpenHint}</p>
          </div>
        )}

        {fullLoadoutOpen && (
          <Suspense fallback={null}>
            <FullLoadoutModal
              open
              onClose={() => setFullLoadoutOpen(false)}
              onChanged={refreshWeapons}
            />
          </Suspense>
        )}
      </>
    ) : (
      <WeaponCustomizer
        weapon={selectedWeapon}
        onClose={() => setSelectedWeapon(null)}
        onReset={handleResetWeapon}
        onSave={async (data) => {
          if (data.type === 'custom' && data.other === 'agent' && data.team == null) return;

          const knifeToEquip =
            selectedWeapon?.category === 'Knife' &&
            selectedWeapon?.name &&
            selectedWeapon.name !== 'knife'
              ? selectedWeapon
              : null;

          // Close first so Save always leaves the editor
          setSelectedWeapon(null);

          try {
            if (data.type === 'custom') {
              switch (data.other) {
                case 'agent':
                  await handleSaveAgent(data);
                  break;
                case 'gloves':
                  await handleSaveGloves(data);
                  break;
                case 'music':
                  await handleSaveMusic(data);
                  break;
                case 'pin':
                  await handleSavePin(data);
                  break;
                default:
                  break;
              }
              invalidateApiCache('skins.php');
              refreshWeapons();
              return;
            } else {
              // Equip knife first so active model is never lost if skin save is slow/fails
              if (knifeToEquip) {
                await setKnifeForCurrentTeam(knifeToEquip, true);
              }
              await handleSaveWeapon(data);
            }
          } catch (err) {
            console.error('Error saving:', err);
            return;
          }

          setDbSkins((prev) => {
            const copy = [...prev];
            const def = Number(data.weapon_defindex);
            const index = copy.findIndex((s) => Number(s.weapon_defindex) === def);

            const nextRow = {
              weapon_defindex: def,
              weapon_paint_id: data.paint,
              weapon_wear: data.wear,
              weapon_seed: data.seed,
              weapon_nametag: data.nametag,
              weapon_stattrak: data.statTrak != null ? 1 : 0,
              weapon_stattrak_count: data.statTrak || 0,
              weapon_keychain: `${data.keychainId || 0};${data.offsetX || 0};${data.offsetY || 0};${data.offsetZ || 0};${data.keychainSeed || 0}`,
              weapon_sticker_0: serializeSticker(data.stickers?.[0]),
              weapon_sticker_1: serializeSticker(data.stickers?.[1]),
              weapon_sticker_2: serializeSticker(data.stickers?.[2]),
              weapon_sticker_3: serializeSticker(data.stickers?.[3]),
              weapon_sticker_4: serializeSticker(data.stickers?.[4]),
            };

            if (index !== -1) {
              copy[index] = { ...copy[index], ...nextRow };
            } else {
              copy.push(nextRow);
            }
            return copy;
          });

        }}
      />
    )}
    </Suspense>
  </div>
);

}
