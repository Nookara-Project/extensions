'use strict';
// runs every block of the old all in one extension and the split ones against the same fake server and compares what they do.
// run: node check.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { MODULES, CORE_ID } = require('./manifest');

const DIST = path.join(__dirname, '..', 'dist');
const OLD = fs.readFileSync(path.join(__dirname, '..', '..', 'velora_extension.js'), 'utf8');
const files = Object.fromEntries(Object.entries(MODULES).map(([k, m]) => [k, fs.readFileSync(path.join(DIST, m.file), 'utf8')]));

const BlockType = { COMMAND: 'command', REPORTER: 'reporter', BOOLEAN: 'Boolean', HAT: 'hat', EVENT: 'event', LABEL: 'label', BUTTON: 'button', CONDITIONAL: 'conditional', LOOP: 'loop', XML: 'xml' };
const ArgumentType = { ANGLE: 'angle', BOOLEAN: 'Boolean', COLOR: 'color', NUMBER: 'number', STRING: 'string', MATRIX: 'matrix', NOTE: 'note', IMAGE: 'image' };

const USER = { id: 7, username: 'testuser', scopes: 2 ** 18 - 1, rank: 'member' };
const reply = (url, method) => {
  if (url.includes('/auth/validate')) return { valid: true, user: USER };
  if (url.includes('/account/me')) return { account: { id: 7, username: 'testuser', credits: 5, badges: ['a'] }, profile: { pfp: 'x' } };
  return { success: true, url: url.replace(/^https?:\/\/[^/]+/, ''), method };
};

function world() {
  const frames = [], calls = [];
  const listeners = {};
  const sockets = [];
  const stubs = new Map();
  class FakeSocket {
    constructor(url) { this.url = url; this.readyState = 1; sockets.push(this); setTimeout(() => { if (this.onopen) this.onopen(); }, 0); }
    send(frame) {
      if (typeof frame === 'string') {
        const parsed = JSON.parse(frame); frames.push(parsed.type);
        if (parsed.type === 'auth_token') setTimeout(() => this.deliver({ type: 'auth_success', user: USER }), 0);
      } else frames.push('binary');
    }
    close() { this.readyState = 3; if (this.onclose) this.onclose({}); }
    deliver(frame) { if (this.onmessage) this.onmessage({ data: JSON.stringify(frame) }); }
  }
  const runtime = { on(event, fn) { (listeners[event] = listeners[event] || []).push(fn); }, emit(event, ...args) { for (const fn of listeners[event] || []) fn(...args); }, startHats() { return []; } };
  const registered = [];
  const ctx = {
    console: { ...console, error() {}, warn() {}, log() {} }, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, URL, URLSearchParams, TextEncoder, TextDecoder, btoa, atob, Uint8Array, FormData, Blob,
    WebSocket: FakeSocket, Audio: class { play() { return Promise.resolve(); } },
    fetch: async (url, options = {}) => {
      const u = String(url);
      calls.push(`${options.method || 'GET'} ${u}`);
      const data = reply(u, options.method || 'GET');
      return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data), blob: async () => new Blob(['x']), headers: { get: () => null } };
    },
    crypto: globalThis.crypto,
  };
  ctx.window = { open: () => null, addEventListener() {}, removeEventListener() {}, screen: {}, location: { href: 'https://turbowarp.org/editor', origin: 'https://turbowarp.org' } };
  ctx.document = { addEventListener() {}, createElement: () => ({ style: {}, click() {}, addEventListener() {}, setAttribute() {}, append() {}, remove() {} }), body: { appendChild() {}, append() {} }, hidden: false };
  ctx.navigator = {};
  ctx.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
  ctx.location = ctx.window.location;
  const Scratch = {
    BlockType, ArgumentType, TargetType: { SPRITE: 'sprite', STAGE: 'stage' },
    Cast: { toString: v => String(v ?? ''), toNumber: v => Number(v) || 0, toBoolean: Boolean },
    vm: { runtime, extensionManager: { isExtensionLoaded: () => true, refreshBlocks: () => Promise.resolve(), loadExtensionURL: () => Promise.resolve() } },
    extensions: { unsandboxed: true, register(ext) { registered.push(ext); runtime.emit('EXTENSION_ADDED', ext.getInfo()); } },
    translate: s => s,
  };
  ctx.Scratch = Scratch;
  vm.createContext(ctx);
  return { ctx, runtime, registered, frames, calls, sockets, load: code => vm.runInContext(code, ctx), stubs };
}

const argsFor = block => Object.fromEntries(Object.entries(block.arguments || {}).map(([k, a]) => [k, a.defaultValue ?? (a.type === 'number' ? 1 : 'x')]));
const clean = v => JSON.stringify(v, (k, x) => typeof x === 'function' ? undefined : x);
const settle = () => new Promise(r => setTimeout(r, 2));

async function callAll(exts, revive) {
  const out = {};
  for (const ext of exts) {
    for (const block of ext.getInfo().blocks) {
      if (!block.opcode || block.blockType === 'hat' || block.blockType === 'event') continue;
      // blocks that wait for a popup, timer or real socket reply cant finish against a fake server
      if (/openAppLogin|openLoginPrompt|openFilePicker|openCheckout|uploadImage|uploadAudio|uploadVideo|uploadPfp|joinVoice|voiceMic|voiceCallUser|callUser|acceptCall|setMic|stopCall|bfJoin|sendIM|replyToStatus|logout/.test(block.opcode)) { if (typeof ext[block.opcode] !== 'function') out[block.opcode] = 'MISSING'; continue; }
      revive();
      let result;
      try {
        const fn = ext[block.opcode];
        if (typeof fn !== 'function') { out[block.opcode] = 'MISSING'; continue; }
        result = await Promise.race([Promise.resolve(fn.call(ext, argsFor(block), {})), new Promise(r => setTimeout(() => r('__timeout__'), 200))]);
        out[block.opcode] = clean(result);
      } catch (error) {
        out[block.opcode] = 'ERR ' + error.message;
      }
    }
  }
  return out;
}

(async () => {
  let bad = 0;
  const fail = msg => { bad++; console.log('FAIL', msg); };

  // 1. the old one, signed in
  const old = world();
  old.load(OLD);
  const oldExt = old.registered[0];
  await oldExt.loginWithToken({ TOKEN: 'tok' });
  await settle();

  // 2. the split ones, add-ons first because thats what a project load can do
  const fresh = world();
  for (const key of ['chat', 'voice', 'payments', 'data', 'social', 'profiles']) fresh.load(files[key]);
  if (fresh.registered.length !== 6) fail('add-ons did not all register without the core');
  const pay = fresh.registered.find(e => e.getInfo().id === MODULES.payments.id);
  if (!pay.getInfo().blocks.some(b => b.func === '_addCore')) fail('no Add Nookara Login button while the core is missing');
  try { await pay.getBalance({}); fail('a block worked without the core'); } catch (error) { if (!/Nookara Login/.test(error.message)) fail('wrong error without the core: ' + error.message); }
  fresh.load(files.login);
  const core = fresh.runtime[`ext_${CORE_ID}`];
  if (!core?.api) fail('core did not put itself on the runtime');
  if (pay.getInfo().blocks.some(b => b.func === '_addCore')) fail('button still shown after the core loaded');
  await core.loginWithToken({ TOKEN: 'tok' });
  await settle();
  if (pay._token !== 'tok' || !pay._authenticated) fail('add-on does not see the sign-in');
  if (fresh.sockets.length !== 1) fail(`expected one socket, got ${fresh.sockets.length}`);

  // 3. every block both ways
  const a = await callAll([oldExt], () => { oldExt._token = 'tok'; oldExt._authenticated = true; });
  const b = await callAll(fresh.registered.filter(e => e !== core).concat(core), () => { core._token = 'tok'; core._authenticated = true; });
  const diffs = [];
  for (const op of Object.keys(a)) {
    if (!(op in b)) { if (!/^_/.test(op)) diffs.push(`${op}: only in old`); continue; }
    if (op !== 'lastActionOutput' && a[op] !== b[op]) diffs.push(`${op}:\n     old ${String(a[op]).slice(0, 150)}\n     new ${String(b[op]).slice(0, 150)}`);
  }
  for (const op of Object.keys(b)) if (!(op in a) && b[op] === 'MISSING') diffs.push(`${op}: missing`);
  const missing = Object.entries(b).filter(([, v]) => v === 'MISSING').map(([k]) => k);
  if (missing.length) fail('blocks with no function: ' + missing.join(', '));

  // 4. same requests went out
  const norm = list => list.map(x => x.replace(/[?&]_=\d+/, '')).sort();
  const oldCalls = new Set(norm(old.calls)), newCalls = new Set(norm(fresh.calls));
  const lost = [...oldCalls].filter(x => !newCalls.has(x));
  const gained = [...newCalls].filter(x => !oldCalls.has(x));

  // 5. socket frames reach the add-ons
  const social = fresh.registered.find(e => e.getInfo().id === MODULES.social.id);
  fresh.sockets[0].deliver({ type: 'im_received', message: { from: 'someone', body: 'hi' } });
  if (social.lastIMSender() !== 'someone' && !social._lastIM) fail('social add-on missed im_received');
  fresh.sockets[0].deliver({ type: 'balance_changed', delta: 3 });
  if (!pay._evtBalanceChanged) fail('payments add-on missed balance_changed');
  const voice = fresh.registered.find(e => e.getInfo().id === MODULES.voice.id);
  fresh.sockets[0].deliver({ type: 'voice_call_incoming', callId: 'c', from: 'x', room: 'r' });
  if (voice.voiceCaller() !== 'x') fail('voice add-on missed voice_call_incoming');
  const chat = fresh.registered.find(e => e.getInfo().id === MODULES.chat.id);
  if (chat.serialize === undefined) fail('chat lost serialize');

  // the plain menu words and the old values both work, and no block lost an input
  core._accountObj = { account: { id: 7 }, profile: { pfp: 'pic' } };
  core._authenticated = true;
  if (core.getAccountKey({ KEY: 'pfp' }) !== 'pic' || core.getAccountKey({ KEY: 'avatar_url' }) !== 'pic') fail('pfp menu word');
  if (!core.keyExists({ KEY: 'pfp' })) fail('keyExists does not take the plain word');
  if (chat.bfPermissionBit({ PERMISSION: 'admin' }) !== 512 || chat.bfPermissionBit({ PERMISSION: 'ADMIN' }) !== 512) fail('permission menu word');
  // ember permission numbers <-> names, both ways, with words, unknown bits and numbers past 2^53
  for (const ext of [chat, oldExt]) {
    if (ext.bfPermissionsJson({ BITS: 257 }) !== '["SEND","ATTACH"]') fail('permissions as JSON');
    if (ext.bfPermissionsJson({ BITS: '0' }) !== '[]' || ext.bfPermissionsJson({ BITS: '0x101' }) !== '["SEND","ATTACH"]') fail('permissions as JSON: 0 / hex');
    if (ext.bfPermissionsNumber({ NAMES: '["SEND","ATTACH"]' }) !== 257 || ext.bfPermissionsNumber({ NAMES: 'send messages, attach files' }) !== 257) fail('number for permissions');
    if (ext.bfPermissionsNumber({ NAMES: '[]' }) !== 0 || ext.bfPermissionsNumber({ NAMES: '"admin"' }) !== 512) fail('number for permissions: empty / one name');
    if (ext.bfPermissionsJson({ BITS: 1073741824 + 4096 }) !== '["UNMARKED_ALIASES","BIT_30"]' || ext.bfPermissionsNumber({ NAMES: '["UNMARKED_ALIASES","BIT_30"]' }) !== 1073745920) fail('unknown bits round trip');
    if (ext.bfPermissionsNumber({ NAMES: '["BIT_60","SEND"]' }) !== '1152921504606846977' || !ext.bfPermissionsJson({ BITS: '1152921504606846977' }).endsWith('"BIT_60"]')) fail('permissions past 2^53');
    const rejects = async f => { try { await f(); return false; } catch { return true; } }; // the extension turns a thrown error into a rejected promise
    if (!(await rejects(() => ext.bfPermissionsNumber({ NAMES: '["NOPE"]' })))) fail('unknown permission name should throw');
    if (!(await rejects(() => ext.bfPermissionsJson({ BITS: 'abc' })))) fail('bad permission number should throw');
    const all = JSON.parse(ext.bfPermissionsJson({ BITS: 8191 }));
    if (ext.bfPermissionsNumber({ NAMES: JSON.stringify(all) }) !== 8191 || all.length !== 13) fail('all permissions round trip');
  }
  // mention tokens (2.0.12): <@id> / <#cid>, a plain @name is not a mention, message links both ways
  for (const ext of [chat, oldExt]) {
    const m = JSON.parse(ext.bfMentionsJson({ TEXT: 'hi <@v:42> <@7> <@v:42> <#c0123456789> <@&rabcdef0123> @here' }));
    if (JSON.stringify([m.users, m.channels, m.roles, m.everyone, m.here]) !== '[["v:42","7"],["c0123456789"],["rabcdef0123"],false,true]') fail('mentions as JSON');
    if (JSON.parse(ext.bfMentionsJson({ TEXT: '@yell at me for your projects' })).users.length) fail('a plain @name is not a mention');
    if (await ext.bfMentionUser({ USER: 'v:42', SERVER: 's1' }) !== '<@v:42>' || await ext.bfMentionUser({ USER: '@42', SERVER: 's1' }) !== '<@42>') fail('mention text for an id');
    const link = JSON.parse(ext.bfMessageLinkJson({ LINK: 'https://ember.nookara.cc/#/i/https%3A%2F%2Fchat.example.com/s/s0123456789/c0123456789/55' }) || '{}');
    if (JSON.stringify(link) !== '{"server":"https://chat.example.com","sid":"s0123456789","cid":"c0123456789","message":"55"}') fail('message link as JSON');
    if (ext.bfMessageLinkJson({ LINK: 'https://example.com/#/s/s0123456789/c0123456789' }) !== '' || ext.bfMessageLinkJson({ LINK: 'https://ember.nookara.cc/#/dm/nat' }) !== '') fail('not a message link');
  }
  if (core.getInfo().blocks.find(b => b.opcode === 'getAccountKey').text !== 'get [KEY]') fail('plain wording not applied');
  const inputs = t => (t.match(/\[[A-Z_0-9]+\]/g) || []).sort().join();
  const oldBlocks = new Map(oldExt.getInfo().blocks.filter(b => b.opcode).map(b => [b.opcode, b]));
  for (const ext of fresh.registered) for (const block of ext.getInfo().blocks) {
    if (!block.opcode) continue;
    const was = oldBlocks.get(block.opcode);
    if (inputs(block.text) !== inputs(was.text) || Object.keys(block.arguments || {}).sort().join() !== Object.keys(was.arguments || {}).sort().join()) fail('inputs changed on ' + block.opcode);
  }

  // 6. logout goes everywhere
  const before = fresh.sockets[0];
  await core.logout();
  if (pay._token !== null || social._authenticated) fail('add-ons still signed in after logout');
  if (before.readyState !== 3) fail('socket still open after logout');

  // 7. converting a project
  const { migrateProject } = require('../../public/assets/extensions/migrate-core.js');
  const map = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'assets', 'extensions', 'block-map.json'), 'utf8'));
  const project = { extensions: ['pen', 'velora'], extensionURLs: { velora: 'https://ikelene.net/gallery/extensions/velora_extension.js' }, monitors: [{ id: 'velora_getBalance', opcode: 'velora_getBalance' }],
    targets: [{ extensionStorage: { velora: { instances: ['https://chat.ikelene.net'] } }, blocks: { a: { opcode: 'velora_subscribe', parent: null, inputs: { PERIOD: [1, 'b'] } }, b: { opcode: 'velora_menu_periodMenu', parent: 'a' }, c: { opcode: 'motion_movesteps' }, d: { opcode: 'velora_loginWithToken' } } }] };
  const moved = migrateProject(project, map);
  if (!moved.ok || moved.used.join() !== 'login,chat,payments') fail('project conversion: ' + JSON.stringify(moved));
  if (project.targets[0].blocks.b.opcode !== MODULES.payments.id + '_menu_periodMenu') fail('menu shadow not moved: ' + project.targets[0].blocks.b.opcode);
  if (project.targets[0].blocks.c.opcode !== 'motion_movesteps') fail('touched a normal block');
  if (project.monitors[0].id !== MODULES.payments.id + '_getBalance') fail('monitor id not moved');
  if (project.extensions.includes('velora') || !project.extensions.includes('pen') || !project.extensions.includes(MODULES.login.id)) fail('extensions list wrong: ' + project.extensions);
  if (project.extensionURLs.velora || !project.extensionURLs[MODULES.login.id]) fail('extension urls wrong');
  if (!project.targets[0].extensionStorage[MODULES.chat.id]) fail('saved servers not moved');
  const strange = migrateProject({ targets: [{ blocks: { a: { opcode: 'velora_notARealBlock' } } }] }, map);
  if (strange.ok || strange.unknown[0] !== 'notARealBlock') fail('unknown block not refused');
  if (!migrateProject({ targets: [{ blocks: { a: { opcode: 'motion_movesteps' } } }] }, map).none) fail('non Nookara project not spotted');

  // 8. forums loads on its own
  const forums = world();
  forums.load(fs.readFileSync(path.join(DIST, 'nookara-forums.js'), 'utf8'));
  if (await forums.registered[0].directory() === undefined) fail('forums directory');
  if (forums.calls[0] !== 'GET https://forums.nookara.cc/forums/api/directory') fail('forums url: ' + forums.calls[0]);

  // 9. chat signs people in itself, without Nookara Login: an account of one homeserver, its servers there and on another one
  {
    const solo = world(), log = [], sockets = [];
    const HOME = 'https://chat.home.example', AWAY = 'https://away.example';
    let pending = 1, renewals = 0, valid = null, fields = { pet: 'fox' };
    const servers = { [HOME]: ['saaaaaaaa01'], [AWAY]: ['sbbbbbbbb02'] };
    const disco = (origin, domain) => ({ software: 'ember-server', protocol: 1, accounts_mode: 'local', homeserver: { domain }, federation: { accepts_remote: 'all' }, login: { device_authorization_url: origin + '/api/v2/auth/device' }, social: { api_url: origin + '/api/v2' } });
    solo.ctx.fetch = async (url, o = {}) => {
      const u = new URL(url), m = o.method || 'GET', auth = (o.headers?.Authorization || '').slice(7), body = typeof o.body === 'string' ? JSON.parse(o.body) : {};
      log.push(`${m} ${u.href}${auth ? ' ' + auth : ''}`);
      const ok = d => ({ ok: true, status: 200, json: async () => d }), no = (status, error) => ({ ok: false, status, json: async () => ({ error }) });
      if (u.origin === 'https://home.example') return ok({ homeserver: HOME });
      if (u.pathname.startsWith('/.well-known/')) return ok(u.origin === HOME ? disco(HOME, 'home.example') : disco(AWAY, 'away.example'));
      if (u.pathname === '/api/v2/auth/device') return ok({ device_code: 'dc', user_code: 'BCDF-GHJK', verification_uri_complete: HOME + '/account/device?code=BCDF-GHJK', interval: 1, expires_in: 60 });
      if (u.pathname === '/api/v2/auth/device/token') {
        if (body.grant_type === 'refresh_token') { renewals++; valid = 'home-2'; return ok({ access_token: 'home-2', refresh_token: 'r2', expires_in: 3600 }); }
        if (pending-- > 0) return no(400, 'authorization_pending');
        valid = 'home-1';
        return ok({ access_token: 'home-1', refresh_token: 'r1', expires_in: 3600, account: { id: 'l:1', username: 'alice', domain: 'home.example', handle: 'alice@home.example', display_name: 'Alice', avatar_url: null } });
      }
      if (u.pathname === '/api/v2/auth/remote') return body.token === `pass for ${AWAY}` ? ok({ access_token: 'away-1', refresh_token: 'x', expires_in: 3600 }) : no(401, 'invalid_token');
      if (u.pathname === '/api/v2/users/lookup') return ok({ id: 'l:9', handle: 'bob@away.example' });
      if (u.pathname.startsWith('/i/')) return ok({ code: 'abc', server: { sid: 'sbbbbbbbb02', name: 'Away' } });
      if (auth !== (u.origin === HOME ? valid : 'away-1')) return no(401, 'invalid_session');
      if (u.pathname === '/api/v2/auth/remote-token') return ok({ token: 'pass for ' + body.audience });
      if (u.pathname === '/api/v1/me') return ok({ user: u.origin === HOME ? { id: 'l:1', username: 'alice', kind: 'local' } : { id: 'l:1@home.example', username: 'alice@home.example', kind: 'remote' } });
      if (u.pathname === '/api/v1/servers') return ok({ servers: servers[u.origin].map(sid => ({ sid, name: sid })) });
      if (/^\/api\/v1\/servers\/\w+$/.test(u.pathname)) return ok({ server: { sid: u.pathname.split('/').pop(), name: 'x' }, channels: [{ cid: 'c1', name: 'general', type: 'text' }], roles: [] });
      if (u.pathname.startsWith('/api/v1/join/')) return ok({ server: { sid: 'sbbbbbbbb02', name: 'Away' } });
      if (u.pathname.endsWith('/messages') && m === 'POST') return ok({ message: { id: '5', channel: 'c1', body: body.message } });
      if (u.pathname === '/api/v2/profile/fields') return ok({ fields });
      if (u.pathname.startsWith('/api/v2/profile/fields/')) { const key = u.pathname.split('/').pop(); if (m === 'PUT') fields[key] = body.value; else delete fields[key]; return ok({ ok: true }); }
      if (u.pathname === '/api/v2/social/profile/l%3A9%40away.example/fields') return ok({ fields: { pet: 'cat' } });
      return ok({});
    };
    solo.ctx.AbortSignal = AbortSignal;
    solo.ctx.WebSocket = class {
      constructor(url) { this.readyState = 1; sockets.push(url); setTimeout(() => this.onopen?.(), 0); }
      send(text) { const f = JSON.parse(text); setTimeout(() => this.onmessage?.({ data: JSON.stringify(f.type === 'auth' ? { type: 'auth_success' } : { type: 'chat_ready' }) }), 0); }
      close() { this.readyState = 3; }
    };
    solo.load(files.chat);
    const me = solo.registered[0], same = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) fail(`own sign-in: ${what}: ${JSON.stringify(got)}`); };
    const refuses = async (run, words, what) => { try { await run(); fail(`own sign-in: ${what} should fail`); } catch (error) { if (!words.test(error.message)) fail(`own sign-in: ${what}: ${error.message}`); } };
    same(me.hsSignedIn({}), false, 'signed in at first');
    await refuses(() => me.hsMyServers({}), /sign in to Ember/, 'my servers before signing in');
    await refuses(() => me.biMyInstances({}), /Nookara Login/, 'a Nookara block without Nookara Login');
    await me.hsSignIn({ HOMESERVER: 'alice@home.example' });
    same([me.hsSignedIn({}), me.hsAccount({ PROP: 'handle' }), me.hsAccount({ PROP: 'id' }), me.hsAccount({ PROP: 'display name' }), me.hsAccount({ PROP: 'homeserver' })], [true, 'alice@home.example', 'l:1@home.example', 'Alice', 'home.example'], 'the account');
    same(JSON.parse(await me.hsMyServers({})).map(s => [s.id, s.homeserver]), [['saaaaaaaa01', 'home.example']], 'my servers');
    await me.biSend({ TEXT: 'hi', CHANNEL: 'general', URL: 'saaaaaaaa01' });
    await me.biJoinInvite({ CODE: AWAY + '/i/abc', URL: '' });
    await me.biSend({ TEXT: 'hi', CHANNEL: 'general', URL: 'sbbbbbbbb02' });
    if (!log.includes(`POST ${AWAY}/api/v1/channels/c1/messages away-1`)) fail('own sign-in: no message on the other homeserver');
    if (log.some(x => x.startsWith(`POST ${AWAY}`) && /home-\d/.test(x))) fail('own sign-in: the home token went to another homeserver');
    same(await me.biMyId({ URL: 'sbbbbbbbb02' }), 'l:1@home.example', 'my id on the other homeserver');
    await me.hsSetField({ KEY: 'score', VALUE: 7 }); await me.hsSetField({ KEY: 'save', VALUE: '{"level":2}' });
    same([fields.score, fields.save, await me.hsField({ KEY: 'save', USER: '' }), await me.hsField({ KEY: 'nope', USER: '' }), await me.hsField({ KEY: 'pet', USER: 'bob@away.example' })], [7, { level: 2 }, '{"level":2}', '', 'cat'], 'profile fields');
    await me.hsDeleteField({ KEY: 'score' });
    same(JSON.parse(await me.hsFields({ USER: '' })), { pet: 'fox', save: { level: 2 } }, 'fields after deleting one');
    await refuses(() => me.hsSetField({ KEY: 'Bad Key', VALUE: 'x' }), /small letters/, 'a bad field name');
    valid = 'gone'; // the homeserver ended the session early: it is renewed and the block carries on
    await me.biSend({ TEXT: 'again', CHANNEL: 'general', URL: 'saaaaaaaa01' });
    same([renewals, me.biConnected({ URL: 'saaaaaaaa01' })], [1, true], 'renewing');
    const saved = JSON.stringify(me.serialize());
    if (/home-|away-|r1|r2|alice/.test(saved)) fail('own sign-in: the project keeps who is signed in: ' + saved);
    same(JSON.parse(saved).homeservers, ['home.example', 'away.example'], 'homeservers in the project');
    me.hsSignOut({});
    same([me.hsSignedIn({}), me.biConnected({ URL: 'saaaaaaaa01' })], [false, false], 'after signing out');
    if (!log.includes(`POST ${HOME}/api/v1/auth/logout home-2`) || !log.includes(`POST ${AWAY}/api/v1/auth/logout away-1`)) fail('own sign-in: sessions not ended');
    pending = 99;
    const waiting = me.hsSignIn({ HOMESERVER: 'home.example' });
    setTimeout(() => me.hsSignOut({}), 50);
    await refuses(() => waiting, /cancelled/, 'a cancelled sign-in');
    // voice channels need no Nookara Login either, calls do
    const v = world(); v.load(files.voice);
    if (v.registered[0].inVoice({}) !== false) fail('voice: in voice? without the core');
    await refuses(() => v.registered[0].voiceCallUser({ USER: 'x' }), /Nookara Login/, 'a Nookara call without Nookara Login');
  }

  console.log(`${Object.keys(a).length} blocks compared, ${diffs.length} differ, ${lost.length} requests lost, ${gained.length} extra`);
  if (process.argv.includes('--verbose')) {
    for (const d of diffs) console.log(' ', d);
    for (const x of lost) console.log('  lost', x);
    for (const x of gained) console.log('  extra', x);
  }
  if (diffs.length || lost.length) bad++;
  console.log(bad ? 'NOT OK' : 'OK');
  process.exit(bad ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
