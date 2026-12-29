import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderCatalog } from '../frontend/catalog.mjs'
import { itemName, itemProps, matchesItem, rarityLabel } from '../frontend/src/lib/itemDisplay.js'

async function catalog(type) {
  const file = new URL(`../frontend/public/data/${type}_en.json`, import.meta.url)
  return JSON.parse(await renderCatalog(file, type))
}

test('same paint ID on different weapons keeps separate grades; mixed-language queries work', async () => {
  const skins = await catalog('skins')
  const glock = skins.find(s => s.weapon_defindex === 4 && Number(s.paint) === 38)
  const knife = skins.find(s => s.weapon_defindex === 507 && Number(s.paint) === 38)
  assert.equal(itemName(glock, 'zh'), '格洛克18型 | 渐变之色')
  assert.equal(itemName(glock, 'en'), 'Glock-18 | Fade')
  assert.equal(itemProps(glock, 'zh').style['--rarity'], '#8847ff')
  assert.equal(itemProps(knife, 'zh').style['--rarity'], '#eb4b4b')
  assert.ok(matchesItem(glock, ['glock', '渐变']))
  assert.ok(!matchesItem(knife, ['glock', '渐变']))
  const howl = skins.find(s => s.weapon_defindex === 16 && Number(s.paint) === 309)
  assert.equal(rarityLabel(howl, 'zh'), '违禁')
  assert.equal(itemProps(howl, 'zh').style['--rarity'], '#e4ae39')
})

test('model, sticker and music kit identities survive localization', async () => {
  const agents = await catalog('agents')
  const agent = agents.find(a => a.model === 'tm_professional/tm_professional_varf5')
  assert.match(itemName(agent, 'zh'), /达里尔/)
  assert.equal(rarityLabel(agents.find(a => a.model === 'null'), 'zh'), '')
  const sticker = (await catalog('stickers')).find(s => s.id === '2')
  assert.ok(matchesItem(sticker, ['shooter', '闪亮']))
  for (const name of ['music', 'music_kits']) {
    const kits = await catalog(name)
    assert.match(itemName(kits.find(k => k.id === '32'), 'zh'), /^StatTrak™ 音乐盒/)
    assert.doesNotMatch(itemName(kits.find(k => k.id === '4'), 'zh'), /StatTrak/)
  }
  const unknown = { name: 'New item' }
  assert.equal(itemName(unknown, 'zh'), 'New item')
  assert.equal(itemProps(unknown, 'zh').style, undefined)
})
