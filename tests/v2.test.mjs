import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createConnection } from 'mysql2/promise'
import { decode } from 'fast-png'
import jsQR from 'jsqr'
import { mysqlTransport } from '../api/mysql-options.js'

// Never select the site's DB. Only use a disposable schema on a local test server.
test('Game login, cross-team equipment, sharing and restoration on MySQL', { timeout: 30000 }, async t => {
  const env = {
    ...process.env, HOST: '127.0.0.1', PORT: '0', DOMAIN_NAME: 'http://localhost:5173',
    DB_HOST: '127.0.0.1', DB_PORT: process.env.TEST_MYSQL_PORT || '3306',
    DB_NAME: `wp_test_${randomBytes(8).toString('hex')}`, DB_USER: process.env.TEST_MYSQL_USER || 'root',
    DB_PASS: process.env.TEST_MYSQL_PASSWORD || '', STEAM_API_KEY: '',
    DB_SSL: '', DB_SSL_CA: '', DB_SERVER_PUBLIC_KEY: process.env.TEST_MYSQL_PUBLIC_KEY || '',
    SESSION_SECRET: randomBytes(32).toString('hex'), GAME_SERVER_API_KEY: randomBytes(32).toString('hex'),
  }
  const admin = await createConnection({ host: env.DB_HOST, port: +env.DB_PORT, user: env.DB_USER, password: env.DB_PASS, ...mysqlTransport(env) })
  await admin.query(`CREATE DATABASE ${env.DB_NAME}`)
  let server
  t.after(async () => {
    if (server && server.exitCode == null && !server.signalCode) {
      const exited = once(server, 'exit')
      server.kill()
      await exited
    }
    await admin.query(`DROP DATABASE ${env.DB_NAME}`)
    await admin.end()
  })
  execFileSync(process.execPath, ['scripts/init-db.mjs'], { env })
  server = spawn(process.execPath, ['build/node.js'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  const [line] = await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw Error('Server exited before listening') })])
  const port = String(line).match(/127\.0\.0\.1:(\d+)/)[1]
  const get = (path, options) => fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', ...options })
  const headers = { Authorization: `Bearer ${env.GAME_SERVER_API_KEY}` }
  const player = '76561198000000001'
  assert.equal((await get('/api/ready')).status, 200)
  assert.equal((await get('/api/v1/auth/qr/issue', { method: 'POST' })).status, 401)
  assert.equal((await get('/api/v1/auth/qr/issue', { method: 'POST', headers, body: JSON.stringify({ steam_id: 'invalid' }) })).status, 400)
  const login = await get('/api/v1/auth/steam')
  assert.equal(login.status, 302)
  assert.match(login.headers.get('location'), /steamcommunity\.com\/openid/)

  async function issue(id) {
    const response = await get('/api/v1/auth/qr/issue', {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ steam_id: id }),
    })
    assert.equal(response.status, 200)
    const path = new URL((await response.json()).qr_url).pathname
    const png = await get(path)
    assert.equal(png.headers.get('content-type'), 'image/png')
    assert.match(png.headers.get('cache-control'), /no-store/)
    const { width, height, data } = decode(new Uint8Array(await png.arrayBuffer()))
    const pixels = new Uint8ClampedArray(width * height * 4)
    for (let i = 0; i < data.length; i++) {
      pixels.fill(data[i], i * 4, i * 4 + 3)
      pixels[i * 4 + 3] = 255
    }
    const url = new URL(jsQR(pixels, width, height).data)
    assert.equal(url.origin, env.DOMAIN_NAME)
    return { image: path, link: url.pathname + url.search }
  }
  async function signIn(id) {
    const { link, image } = await issue(id)
    const results = await Promise.all([get(link), get(link)])
    assert.deepEqual(results.map(r => r.status).sort(), [302, 401])
    assert.equal((await get(image)).status, 404)
    const cookie = results.find(r => r.status === 302).headers.get('set-cookie').split(';')[0]
    const profile = await get('/api/v1/profile', { headers: { cookie } })
    assert.equal((await profile.json()).steamid, id)
    return async (endpoint, action, params = {}, status = 200) => {
      const team = String(params.team || 'T').toLowerCase()
      const body = { ...params }
      delete body.team
      let method = 'GET'
      let path
      if (endpoint === 'skins' && action === 'bootstrap') path = `/api/v1/loadout?team=${team}`
      else if (endpoint === 'skins' && action === 'bootstrap_both') path = '/api/v1/loadout'
      else if (endpoint === 'skins' && action === 'save') { method = 'PUT'; path = `/api/v1/loadout/${team}/weapons/${body.weapon_defindex}`; delete body.weapon_defindex }
      else if (endpoint === 'skins' && action === 'reset') { method = 'DELETE'; path = `/api/v1/loadout/${team}/weapons/${body.weapon_defindex}`; delete body.weapon_defindex }
      else if (endpoint === 'skins' && action === 'reset_team') { method = 'DELETE'; path = `/api/v1/loadout/${team}` }
      else if (endpoint === 'skins' && action === 'reset_both') { method = 'DELETE'; path = '/api/v1/loadout' }
      else if (endpoint === 'skins' && action === 'agent_save') { method = 'PUT'; path = `/api/v1/loadout/${String(Number(body.agent_team) === 3 ? 'ct' : 't')}/agent`; delete body.agent_team }
      else if (endpoint === 'skins' && action === 'gloves_save') { method = 'PUT'; path = `/api/v1/loadout/${team}/gloves` }
      else if (endpoint === 'skins' && action === 'music_save') { method = 'PUT'; path = `/api/v1/loadout/${team}/music` }
      else if (endpoint === 'skins' && action === 'pin_save') { method = 'PUT'; path = `/api/v1/loadout/${team}/pin` }
      else if (endpoint === 'knife' && action === 'set') { method = 'PUT'; path = `/api/v1/loadout/${team}/knife` }
      else if (endpoint === 'loadouts' && action === 'list') path = '/api/v1/presets'
      else if (endpoint === 'loadouts' && action === 'list_public') path = '/api/v1/presets/public?limit=40'
      else if (endpoint === 'loadouts' && action === 'save') { method = 'POST'; path = '/api/v1/presets' }
      else if (endpoint === 'loadouts' && action === 'get') path = `/api/v1/presets/${body.id}`
      else if (endpoint === 'loadouts' && action === 'set_public') { method = 'POST'; path = `/api/v1/presets/${body.id}/public`; delete body.id }
      else if (endpoint === 'loadouts' && action === 'copy') { method = 'POST'; path = `/api/v1/presets/${body.id}/copy`; delete body.id }
      else if (endpoint === 'loadouts' && action === 'apply') { method = 'POST'; path = `/api/v1/presets/${body.id}/apply`; delete body.id }
      else if (endpoint === 'loadouts' && action === 'delete') { method = 'DELETE'; path = `/api/v1/presets/${body.id}`; delete body.id }
      else throw Error(`Unmapped test action ${endpoint}:${action}`)
      const init = { method, headers: { cookie } }
      if (method === 'POST' || method === 'PUT') { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body) }
      const response = await get(path, init)
      const result = await response.json()
      assert.equal(response.status, status, `${action}: ${JSON.stringify(result)}`)
      return result
    }
  }
  const old = await issue(player)
  const post = await signIn(player)
  assert.equal((await get(old.link)).status, 401)
  const other = await signIn('76561198000000002')
  const skins = (action, params) => post('skins', action, { team: 'T', ...params })
  assert.deepEqual((await skins('bootstrap')).skins, [])
  await post('skins', 'save', { team: 'invalid' }, 400)
  await skins('save', { weapon_defindex: 7, paint: 1171, wear: 0.03, seed: 99, nametag: '测试', stattrak: 1,
    stattrak_count: 42, weapon_sticker_4: '31;0;0.5;0;0;1;90', keychainId: 14, offsetX: 1 })
  await post('knife', 'set', { team: 'CT', knife: 'bayonet' })
  await skins('music_save', { music_id: 4, both_teams: 1 })
  await skins('pin_save', { pin_id: 23 })
  await skins('agent_save', { agent_team: 2, agent_model: 'phoenix' })
  await skins('gloves_save', { team: 'CT', weapon_defindex: 5030, paint: 10018 })
  for (const weapon_defindex of [undefined, '', -1, '5030abc', 1.5, 2147483648]) {
    const result = await post('skins', 'gloves_save', { team: 'CT', weapon_defindex, paint: 0 }, 400)
    assert.equal(result.error, 'Invalid weapon_defindex')
  }
  const saved = await skins('bootstrap_both')
  assert.deepEqual(saved.gloves.gloves_models, [{ weapon_team: 3, weapon_defindex: 5030 }])
  const weapon = saved.t.skins[0]
  assert.equal(weapon.weapon_nametag, '测试')
  assert.equal(weapon.weapon_sticker_4, '31;0;0.5;0;0;1;90')
  assert.equal(weapon.weapon_keychain, '14;1;0;0;0')
  assert.equal(weapon.weapon_stattrak_count, 42)
  assert.equal(saved.ct.knife, 'weapon_bayonet')
  assert.equal(saved.t.knife, 'weapon_knife')
  assert.equal(saved.t.music_id, 4)
  assert.equal(saved.ct.music_id, 4)
  assert.equal(saved.ct.pin_id, null)
  assert.equal(saved.t.pin_id, 23)
  assert.equal(saved.gloves.gloves_skins[0].weapon_paint_id, 10018)
  assert.equal(saved.agents.agent_t, 'phoenix')
  const { id } = await post('loadouts', 'save', { scope: 'both', name: '双阵营' })
  await other('loadouts', 'get', { id }, 404)
  await post('loadouts', 'set_public', { id, is_public: 1 })
  assert.equal(Number((await other('loadouts', 'list_public')).loadouts[0].id), Number(id))
  const copy = await other('loadouts', 'copy', { id })
  assert.equal(copy.is_public, 0)
  await other('loadouts', 'apply', { id: copy.id })
  assert.deepEqual(await other('skins', 'bootstrap_both', { team: 'CT' }), saved)
  await skins('reset_team')
  assert.deepEqual((await skins('bootstrap', { team: 'CT' })).skins, saved.ct.skins)
  await skins('reset_both')
  assert.equal((await post('loadouts', 'list')).loadouts.length, 1)
  await post('loadouts', 'apply', { id })
  assert.deepEqual(await skins('bootstrap_both'), saved)
  assert.equal((await post('loadouts', 'delete', { id })).deleted, 1)
  await skins('gloves_save', { team: 'CT', weapon_defindex: '0', paint: 0 })
  assert.deepEqual((await skins('bootstrap', { team: 'CT' })).gloves.gloves_models,
    [{ weapon_team: 3, weapon_defindex: 0 }])
})
