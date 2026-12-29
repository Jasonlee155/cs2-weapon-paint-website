import { lazy, Suspense, useState, useEffect, useMemo, useDeferredValue, useRef } from 'react';
import './../styles/Weapons.css';
import { useCatalog } from './useCatalog';
import { postApi, invalidateApiCache } from '../lib/postApi'
import { askConfirm } from '../lib/dialogs';
import { useI18n } from '../i18n/I18nProvider';
import { itemProps, matchesItem, rarityLabel } from '../lib/itemDisplay';
import {
  fetchCatalog,
  preloadImagesIdle,
} from '../lib/dataCache';
import {
  buildTeamWeapons,
  resolveCardSkinName,
  selectLoadoutWeapons,
  toWeaponKnifeId,
} from '../lib/loadoutBuild';
import {
  CATEGORY_ORDER,
  CATEGORY_THUMB,
  getWeaponLabel,
  resolveWeaponDefindex,
  sortCategories,
} from '../lib/weaponDisplay';
import { parseStickerString, serializeSticker, STICKER_SLOT_COUNT } from '../lib/stickerFormat';

const WeaponCustomizer = lazy(() => import('./WeaponCustomiser'));
const FullLoadoutModal = lazy(() => import('./FullLoadoutModal'));

const CATEGORY_I18N = {
  All: 'allWeapons',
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
        item: cat,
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
          item: kcCat,
          image: kcCat?.image || '',
        }
      : null;

  const wearNum = Number(dbSkin.weapon_wear);
  const seedNum = Number(dbSkin.weapon_seed);
  // DB default is often ~0.000001 - only show meaningful wear
  const wear =
    Number.isFinite(wearNum) && wearNum > 0.000001
      ? String(Number(wearNum.toFixed(6)))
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

export default function Weapons({ team, category: selectedCategory, onCategoryChange }) {
  const { t, locale } = useI18n();
  const [weaponsBase, setWeaponsBase] = useState([]);
  const [catalogError, setCatalogError] = useState(null);
  const [query, setQuery] = useState('');
  const [compact, setCompact] = useState(false);
  const search = useDeferredValue(query.trim().toLowerCase());
  const [notice, setNotice] = useState(null);
  const [saving, setSaving] = useState(false);
  const [changingKnife, setChangingKnife] = useState(false);
  const activeCategory = useRef(null);
  const gridPosition = useRef(0);
  const [knifeEquipped, setKnifeEquipped] = useState('weapon_knife');
  const [selectedWeapon, setSelectedWeapon] = useState(null);
  const [dbSkins, setDbSkins] = useState([]);
  const [equipment, setEquipment] = useState(null);
  const [dbError, setDbError] = useState(null);
  const [dbBubbleOpen, setDbBubbleOpen] = useState(true);
  const [fullLoadoutOpen, setFullLoadoutOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const refreshWeapons = () => setReloadTick((n) => n + 1);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 3200);
    return () => clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    if (selectedWeapon) {
      window.scrollTo(0, 0);
      return;
    }
    if (gridPosition.current) {
      window.scrollTo(0, gridPosition.current);
      gridPosition.current = 0;
    }
    const current = activeCategory.current;
    if (current && current.parentElement.scrollWidth > current.parentElement.clientWidth) {
      current.parentElement.scrollLeft = current.offsetLeft - 12;
    }
  }, [selectedCategory, selectedWeapon, weaponsBase]);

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

  const skinMap = useCatalog('/data/skins_en.json', dbSkins.length > 0 || (Boolean(search) && selectedCategory !== 'Other'));
  const searchOther = Boolean(search) && (selectedCategory === 'All' || selectedCategory === 'Other');
  const agentsJson = useCatalog('/data/agents_en.json', searchOther || Boolean(equipment?.agentModel && equipment.agentModel !== 'null'));
  const glovesJson = useCatalog('/data/gloves_en.json', searchOther || Boolean(equipment?.glovesData?.gloves_models?.length));
  const musicJson = useCatalog('/data/music_en.json', searchOther || Number(equipment?.musicId) > 0);
  const pinsJson = useCatalog('/data/collectibles_en.json', searchOther || Number(equipment?.pinId) > 0);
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
  const equipped = useMemo(() => new Set(loadoutWeapons), [loadoutWeapons]);
  const categoryLabel = (cat) => t[CATEGORY_I18N[cat]] || cat;
  const { categories, filteredByCategory, matches } = useMemo(() => {
    const all = weapons.filter(w => w.name !== 'knife').sort((a, b) =>
      CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
    const available = sortCategories([...new Set(all.map(w => w.category))]);
    const categories = ['All', 'Loadout', ...available].map(id => ({
      id, count: id === 'All' ? all.length : id === 'Loadout' ? loadoutWeapons.length : all.filter(w => w.category === id).length,
    }));
    const items = selectedCategory === 'All' ? all : selectedCategory === 'Loadout'
      ? loadoutWeapons : all.filter(w => w.category === selectedCategory);
    const matches = new Map();
    if (!search) return { categories, filteredByCategory: items, matches };
    const terms = search.split(/\s+/);
    // Only preview a matching finish, never replace the player's actual equipment.
    const byWeapon = new Map();
    for (const skin of skinMap) {
      const id = Number(skin.weapon_defindex);
      if (byWeapon.has(id) || !Number(skin.paint)) continue;
      if (matchesItem(skin, terms)) byWeapon.set(id, skin);
    }
    const addons = { agent: agentsJson, gloves: glovesJson, music: musicJson, pin: pinsJson };
    const filteredByCategory = items.filter(w => {
      const labels = `${getWeaponLabel(w.name)} ${getWeaponLabel(w.name, 'zh')} ${w.name}`.toLowerCase();
      if (terms.every(term => labels.includes(term)) || (w.item && matchesItem(w.item, terms))) return true;
      if (selectedCategory === 'Loadout') return false;
      const match = w.category === 'Other'
        ? addons[w.type]?.find(row => row.image && (w.type !== 'agent' || Number(row.team) === w.team) && matchesItem(row, terms))
        : byWeapon.get(resolveWeaponDefindex(w));
      if (match) matches.set(w, match);
      return Boolean(match);
    });
    return { categories, filteredByCategory, matches };
  }, [weapons, loadoutWeapons, selectedCategory, search, skinMap, agentsJson, glovesJson, musicJson, pinsJson]);

  useEffect(() => {
    if (!filteredByCategory.length || selectedWeapon) return;
    return preloadImagesIdle(filteredByCategory.map(w => matches.get(w)?.image || w.image), { limit: 12, concurrency: 4 });
  }, [filteredByCategory, selectedWeapon, matches]);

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
  const teamLabel = team === 'CT' ? t.teamCtShort : t.teamTShort;

  const setKnifeForCurrentTeam = async (knifeWeapon, enabled) => {
    const knifeName = enabled
      ? toWeaponKnifeId(knifeWeapon?.name || knifeWeapon)
      : 'weapon_knife';
    setChangingKnife(true);
    try {
      const res = await postApi('knife.php', {
        action: 'set',
        team,
        knife: knifeName,
      });
      if (res?.error || res?.errorDB) {
        throw new Error(res.error || res.errorDB);
      }
      setKnifeEquipped(toWeaponKnifeId(res.knife || knifeName));
      invalidateApiCache('skins.php');
      return true;
    } catch (err) {
      setNotice({ error: true, message: err.message });
      return false;
    } finally {
      setChangingKnife(false);
    }
  };

const handleWeaponClick = (card) => {
  gridPosition.current = window.scrollY;
  const weapon = matches.has(card) ? { ...card, catalogQuery: search } : card;
  const weaponSkin = weapon.dbSkin;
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

  // Refresh from the same team snapshot for guns, addons and resets. A failed
  // request leaves the editor open instead of implying that the change stuck.
  const saveSelection = async (data, reset = false) => {
    if (saving) return;
    setSaving(true);
    try {
      let body;
      if (reset) {
        body = { action: 'reset', weapon_defindex: data.weapon_defindex };
      } else if (data.other === 'agent') {
        if (data.team == null) return;
        body = { action: 'agent_save', agent_model: data.model, agent_team: data.team };
      } else if (data.other === 'gloves') {
        body = { action: 'gloves_save', weapon_defindex: data.defindex, paint: data.paint, wear: data.wear, seed: data.seed };
      } else if (data.other === 'music' || data.other === 'pin') {
        const field = `${data.other}_id`;
        body = { action: `${data.other}_save`, [field]: data[field], both_teams: data.both_teams ? 1 : 0 };
      } else {
        if (selectedWeapon.category === 'Knife' && !await setKnifeForCurrentTeam(selectedWeapon, true)) return;
        body = {
          action: 'save', weapon_defindex: data.weapon_defindex, paint: data.paint, wear: data.wear,
          seed: data.seed, nametag: data.nametag ?? '', stattrak: data.statTrak != null ? 1 : 0,
          stattrak_count: data.statTrak ?? 0, keychainId: data.keychainId ?? 0,
          offsetX: data.offsetX || 0, offsetY: data.offsetY || 0, offsetZ: data.offsetZ || 0,
          keychainSeed: data.keychainSeed || 0,
        };
        for (let i = 0; i < STICKER_SLOT_COUNT; i++) {
          const slot = data.stickers?.[i];
          body[`weapon_sticker_${i}`] = typeof slot === 'string' ? slot : serializeSticker(slot);
        }
      }
      await postApi('skins.php', { ...body, team });
      invalidateApiCache('skins.php');
      refreshWeapons();
      setSelectedWeapon(null);
      setNotice({ message: `${getWeaponLabel(selectedWeapon.name, locale)} · ${t.saved}` });
    } catch (err) {
      setNotice({ error: true, message: err.message });
    } finally {
      setSaving(false);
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
      setNotice({ error: true, message: err.message });
    }
  };


  return (
  <div className="weapons-section">
    {notice && <div className={`inventory-notice${notice.error ? ' is-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.message}</div>}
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
        <div className="inventory">
          <nav className="weapon-categories" aria-label={t.weaponsPickCategory}>
            <h2>{t.weaponsPickCategory}</h2>
            {categories.map(({ id, count }) => (
              <button type="button" className="category-button" key={id}
                ref={id === selectedCategory ? activeCategory : null}
                aria-current={id === selectedCategory ? 'page' : undefined}
                onClick={() => { setQuery(''); onCategoryChange(id); window.scrollTo(0, 0); }}>
                {id === 'All' || id === 'Loadout' ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
                    {id === 'All' ? <path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" /> : <path d="M3 7h18v13H3zM8 7V4h8v3M3 12h18M9 11v3m6-3v3" />}
                  </svg>
                ) : <img src={CATEGORY_THUMB[id]} alt="" draggable={false} />}
                <span title={categoryLabel(id)}>{id === 'Other' ? t.catOtherShort : categoryLabel(id)}</span>
                <small>{count}</small>
              </button>
            ))}
          </nav>
          <div className="inventory__main">
            <header className="weapons-toolbar">
              <h1>{categoryLabel(selectedCategory)} <span aria-live="polite">{filteredByCategory.length}</span></h1>
              <button type="button" className="inventory__compare" onClick={() => setFullLoadoutOpen(true)} title={t.fullLoadoutOpenHint}>
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4" /></svg>
                {t.fullLoadoutTitle}
              </button>
            </header>
            <div className="inventory__filters">
              <label className="inventory__search">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5" /></svg>
                <input type="search" aria-label={t.searchWeapons} placeholder={t.searchWeapons} value={query} onChange={e => setQuery(e.target.value)} />
              </label>
              <button type="button" className="inventory__density" aria-label={t.compactGrid} title={t.compactGrid} aria-pressed={compact} onClick={() => setCompact(v => !v)}>
                <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                  {Array.from({ length: 9 }, (_, i) => <rect key={i} x={i % 3 * 6 + 1} y={Math.floor(i / 3) * 6 + 1} width="4" height="4" rx=".7" />)}
                </svg>
              </button>
              {selectedCategory === 'Loadout' && loadoutWeapons.length > 0 && (
                <button type="button" className="weapons-reset-team" onClick={handleResetTeamSkins} title={t.resetTeamSkinsHint}>{t.resetTeamSkins}</button>
              )}
            </div>
            {selectedCategory === 'Knife' && <p className="inventory__hint">{t.knifeEquipHint}</p>}
            {selectedCategory === 'Other' && <p className="inventory__hint">{t.otherCategoryHint}</p>}
            {selectedCategory === 'Loadout' && loadoutWeapons.length > 0 && <p className="inventory__hint">{t.loadoutCategoryHint}</p>}
            {weaponsBase.length > 0 && !filteredByCategory.length && (
              <div className="inventory__empty" role="status">
                <p>{query ? t.emptyWeapons : t.loadoutActiveEmpty}</p>
                <button type="button" onClick={() => { setQuery(''); onCategoryChange('All'); }}>{t.allWeapons}</button>
              </div>
            )}
            <div className={compact ? 'weapons-grid is-compact' : 'weapons-grid'}>
          {filteredByCategory.map((weapon) => {
            const isKnifeCard = weapon.category === 'Knife';
            const onCurrent = equipped.has(weapon);
            const match = matches.get(weapon);
            const extras = extrasByWeapon.get(weapon);
            const item = match || weapon.item;
            const skinName = resolveCardSkinName(weapon, locale, item);

            return (
              <div
                key={weapon.name}
                {...itemProps(item, locale)}
                className={`weapon-card-shell${onCurrent && !match ? ' is-equipped' : ''}${match ? ' is-match' : ''}`}
              >
                <button
                  type="button"
                  className="weapon-card"
                  disabled={saving || changingKnife || (!equipment && !dbError)}
                  onClick={() => handleWeaponClick(weapon)}
                >
                  <span className="weapon-card__head">
                    <span>{rarityLabel(item, locale) || (weapon.category === 'Other' ? t.catOtherShort : categoryLabel(weapon.category))}</span>
                    {match ? <b>{t.skinListLabel}</b> : onCurrent && <b><svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m2 8 4 4 8-8"/></svg>{t.equipped}</b>}
                  </span>
                  <img src={match?.image || weapon.image} alt="" className="weapon-img" draggable={false} loading="lazy" decoding="async" />
                  {!match && extras.hasAny && <span className="weapon-card__extras">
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
                                {...itemProps(st.item, locale)}
                                loading="lazy"
                                draggable={false}
                              />
                            ) : (
                              <span
                                key={`st-${st.slot}-${st.id}`}
                                className="weapon-card__addon-fallback"
                                {...itemProps(st.item, locale)}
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
                            {...itemProps(extras.keychain.item, locale)}
                            loading="lazy"
                            draggable={false}
                          />
                        ) : (
                          <span
                            className="weapon-card__addon-fallback"
                            {...itemProps(extras.keychain.item, locale)}
                          >
                            KC
                          </span>
                        )
                      )}
                      {(extras.wear || extras.seed) && (
                        <span className="weapon-card__meta-chips">
                          {extras.wear && (
                            <span className="weapon-card__chip weapon-card__chip--dim">
                              {t.wear} {extras.wear}
                            </span>
                          )}
                          {extras.seed && (
                            <span className="weapon-card__chip weapon-card__chip--dim">
                              {t.seed} {extras.seed}
                            </span>
                          )}
                        </span>
                      )}
                  </span>}
                  <span className="weapon-card__meta">
                    <strong className="weapon-name">
                      <span className="weapon-name__text">{getWeaponLabel(weapon.name, locale)}</span>
                      {(weapon.name.includes('music') || weapon.name.includes('pin')) && (
                        <span className="wp-beta-badge wp-beta-badge--inline" title={t.betaFeatureHint}>
                          {t.betaBadge}
                        </span>
                      )}
                    </strong>
                    {skinName ? (
                      <em className="weapon-skin">{skinName}</em>
                    ) : (
                      <em className="weapon-sub">{t.defaultFinish}</em>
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
                      disabled={saving || changingKnife || !equipment}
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

          </div>
        </div>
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
      <div inert={saving} aria-busy={saving}>
        <WeaponCustomizer
          weapon={selectedWeapon}
          onClose={() => setSelectedWeapon(null)}
          onReset={data => saveSelection(data, true)}
          onSave={data => saveSelection(data)}
        />
      </div>
    )}
    </Suspense>
  </div>
);

}
