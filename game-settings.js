// ═══════════════════════════════════════════════════════════════════════════
//  game-settings.js — ⚙️ GAME SETTINGS · SMB Game Portal (admin only)
//  v1 · 2026-12-25 · load LAST, after bayani-ville.js. No new backend.
//
//  One page to turn every game ON or OFF, plus 🎌 Holidays as a subtab.
//  Each switch uses the on/off setting that game already has. Before saving, it reads the
//  game's current settings from the server and sends them back with only the switch changed,
//  then reads them again to confirm. A card never shows ON or OFF unless the server said so.
//  🎱 BINGO's switch is in bingo-auto.js (bauSetClosed).
// ═══════════════════════════════════════════════════════════════════════════
(function(){
'use strict';
if(typeof switchAdminTab !== 'function' || typeof GAMES_URL === 'undefined') return;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const pin = () => (typeof _adminPinSession !== 'undefined' && _adminPinSession) || '';
const pickKeys = (o, keys) => { const r = {}; keys.forEach(k => { if(o[k] !== undefined) r[k] = o[k]; }); return r; };
const base = GAMES_URL.replace(/[^/]+$/, '');

async function post(url, body){
  if(!pin()) return { ok:false, error:'Please log in to admin again.' };
  try {
    const r = await fetch(url, { method:'POST', headers:{ 'Content-Type':'application/json' }, cache:'no-store', body:JSON.stringify(Object.assign({ pin:pin() }, body)),
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
    const j = await r.json(); return j && typeof j === 'object' ? j : { ok:false, error:'No answer from the server.' };
  } catch(e){ return { ok:false, error:'Could not reach the server.' }; }
}
const games  = (adminAction, game, payload) => post(GAMES_URL, { action:'admin', adminAction, game:game || null, payload:payload || {} });
const fusion = (adminAction, payload) => post(GAMES_URL, { action:'fusion', op:'admin', adminAction, payload:payload || {} });
const mara   = (adminAction, payload) => post(GAMES_URL, { action:'marathon', mAction:'admin', adminAction, payload:payload || {} });
const park   = (adminAction, payload) => post(base + 'bingo-park', { action:'admin', adminAction, payload:payload || {} });
const raid   = (adminAction, payload) => post(base + 'bingo-park', { action:'raid', raidAction:'admin', adminAction, payload:payload || {} });
const plain  = url => (adminAction, payload) => post(url, { action:'admin', adminAction, payload:payload || {} });
const race = plain(PR_URL), ville = plain(base + 'bayani-ville'), lucky = plain(L9_URL), blind = plain(BS_URL);
const fail = j => { throw new Error((j && j.error) || 'Could not load.'); };
const need = (j, s) => (j && j.ok && s) ? s : fail(j);

// The mini games and Bayani City share one settings call
let _gaP = null, _gaAt = 0;
function gaGet(fresh){ if(fresh || !_gaP || Date.now() - _gaAt > 3000){ _gaAt = Date.now(); _gaP = games('get'); } return _gaP; }
const mini = (k, keys) => ({
  get: async fresh => { const j = await gaGet(fresh); return { on:need(j, j[k]).on !== false }; },
  set: async on => { const j = await gaGet(true); return games('save', k, Object.assign(pickKeys(need(j, j[k]), keys), { on })); } });
const withSettings = (call, keys) => ({
  get: async () => { const j = await call('get'); return { on:need(j, j.settings).on === true }; },
  set: async on => { const j = await call('get'); return call('save', Object.assign(pickKeys(need(j, j.settings), keys), { on })); } });

const SOON = 'Players will see "Coming soon".', CLOSED = 'Players will see "closed right now".';
const GAMES = [
  { g:'Big games', k:'ville', tab:'ville', i:'🌾', n:'Bayani Ville', t:'Everyone can open it', f:'Shows "Coming soon"', w:SOON, api:withSettings(ville, []) },
  { g:'Big games', k:'marathon', tab:'marathon', i:'🏅', n:'World Marathon', t:'Everyone can play', f:'Shows the preview', w:'Players will see the preview only.', api:{
      get: async () => { const j = await mara('state'); if(!j.ok) fail(j); return { on:j.status === 'open', note:j.status === 'beta' ? 'Beta testers only' : '' }; },
      set: async on => { const j = await mara('state'); if(!j.ok) fail(j); const beta = (j.settings && j.settings.betaIds) || []; return mara('status', { status:on ? 'open' : beta.length ? 'beta' : 'off', betaIds:beta }); } } },
  { g:'Big games', k:'city', tab:'bayanicity', i:'🏙️', n:'Bayani City', t:'Open to players', f:'Shows "Coming soon"', w:SOON, api:{
      get: async fresh => { const j = await gaGet(fresh); if(!j.ok) fail(j); return { on:(j.bayanicity || {}).on === true }; },
      set: async on => { const j = await gaGet(true); if(!j.ok) fail(j); return games('save', 'bayanicity', { on, beta:(j.bayanicity || {}).beta || '' }); } } },
  { g:'Big games', k:'race', tab:'petrace', i:'🏁', n:'Pet Race', t:'Open to players', f:'Hidden from players', w:'The game disappears from the player menu.', up:'Staff can register and spend tokens right away.', api:{
      get: async () => { const j = await race('get'); const m = need(j, j.settings).mode; return { on:m === 'live', note:m === 'preview' ? 'Preview only, locked' : '' }; },
      set: async on => race('save', { mode:on ? 'live' : 'off' }) } },
  { g:'Big games', k:'park', tab:'park', i:'🐾', n:'Bayani Park', t:'Open to players', f:'Shows "Coming soon"', w:SOON, api:withSettings(park, ['beta']) },
  { g:'Big games', k:'raid', tab:'park', i:'🪱', n:'Boss Raids', t:'Raids start on schedule', f:'No scheduled raids', w:'Scheduled raids stop. You can still start one by hand in Bayani Park.', up:'Raids will start by themselves on the days set in Bayani Park.', api:withSettings(raid, []) },
  { g:'Big games', k:'bingo', tab:'game', i:'🎱', n:'BINGO', t:'Open to players', f:'Closed, no auto start', w:'Players will see "BINGO is closed right now". Auto Start, Pod Night and Blackout Friday stop, and no new game can start until you turn it back ON.', up:'Players can open BINGO again. Auto Start, Pod Night and Blackout Friday go back to their saved schedules.', api:{
      get: async () => { if(typeof window.bauReadClosed !== 'function') throw new Error('Upload the new bingo-auto.js.'); return { on:!(await window.bauReadClosed()) }; },
      set: async on => window.bauSetClosed(!on) } },
  { g:'Big games', k:'fusion', tab:'fusion', i:'🧪', n:'Fusion Lab', t:'Open to players', f:'Shows "Coming soon"', w:SOON, api:{
      get: async () => { const j = await fusion('get'); return { on:need(j, j.settings).on === true }; },
      set: async on => { const j = await fusion('get'); return fusion('save', { settings:Object.assign({}, need(j, j.settings), { on }) }); } } },
  { g:'Mini games', k:'spin', tab:'spin', i:'🎡', n:'Spin the Wheel', t:'Open to play', f:'Shows "closed"', w:CLOSED, api:mini('spin', ['minBet', 'maxBet', 'perShift', 'slack', 'segments']) },
  { g:'Mini games', k:'highlow', tab:'highlow', i:'📈', n:'Higher or Lower', t:'Open to play', f:'Shows "closed"', w:CLOSED, api:mini('highlow', ['minBet', 'maxBet', 'perShift', 'minVal', 'maxVal', 'winMult', 'slack']) },
  { g:'Mini games', k:'rps', tab:'rps', i:'✊', n:'RPS Duel', t:'Open to play', f:'No new challenges', w:"Players can't send new challenges.", api:mini('rps', ['minStake', 'maxStake', 'stakeStep', 'houseCutPct', 'perShift', 'perPairPerDay', 'expiryHours', 'slack']) },
  { g:'Mini games', k:'lucky9', tab:'lucky9', i:'🃏', n:'Lucky 9 Table', t:'Open to play', f:'Shows "closed"', w:CLOSED, api:withSettings(lucky, ['slack', 'nudge', 'seatsToDeal', 'choiceSeconds', 'passPrice', 'handsPerShift', 'armAt', 'baseBounty', 'perStreak', 'bountyCap', 'milestones']) },
  { g:'Mini games', k:'blind', tab:'lucky9', i:'⏱️', n:'Blind Stop', t:'Open to play', f:'Shows "closed"', w:CLOSED, api:withSettings(blind, ['slack', 'recap', 'winPrize', 'bullseyePrize', 'attemptsPerShift', 'bullseyeWithin', 'mean', 'sd', 'blindAt', 'photoFinish', 'lines']) },
  { g:'Mini games', k:'wheel', tab:'mwheel', i:'💰', n:'Money Wheel', t:'Open to players', f:'Shows "Coming soon"', w:SOON, api:{
      get: async () => { const j = await fusion('wheel_get'); return { on:need(j, j.wheel && j.wheel.settings).on === true }; },
      set: async on => { const j = await fusion('wheel_get'); return fusion('wheel_save', { settings:Object.assign({}, need(j, j.wheel && j.wheel.settings), { on }) }); } } },
];
const byKey = k => GAMES.find(x => x.k === k);
const ST = {};                       // k → { on, note, err, busy }
const S = { filter:'all', msg:'', ok:true, at:0, loading:false, ask:null };

async function read(x, fresh){
  try { const r = await x.api.get(fresh); ST[x.k] = { on:!!r.on, note:r.note || '' }; }
  catch(e){ ST[x.k] = { err:e.message || 'Could not load.' }; }
}
async function loadAll(){
  if(S.loading || !pin()) return;
  S.loading = true; S.at = Date.now(); _gaP = null; render();
  await Promise.all(GAMES.filter(x => !(ST[x.k] && ST[x.k].busy)).map(async x => { await read(x); render(); }));
  S.loading = false; render();
}

// ── page ───────────────────────────────────────────────────────────────────
const css = document.createElement('style');
css.textContent = `
#screen-admin .tab-bar .tab-btn[data-tab="gsettings"]{border:1px solid var(--gold);color:var(--gold);font-size:14px;font-weight:800;padding:12px;margin-bottom:4px;white-space:nowrap}
#screen-admin .tab-bar .tab-btn[data-tab="gsettings"].active{color:#151515}
#screen-admin .tab-bar .tab-btn[data-tab="holidays"]{display:none}
.gs-off{font-size:10px;font-weight:800;padding:2px 7px;border-radius:99px;background:rgba(226,104,95,.2);color:#ff9f96;margin-left:auto}
#screen-admin .tab-bar .adm-chip:has(+ .gs-off){display:none}
#gsMenuCount{font-size:11px;font-weight:800;padding:3px 8px;border-radius:99px;background:#151515;color:#ffb3ab}
.gs-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}
.gs-head h2{margin:0;font-size:22px;font-weight:800;color:var(--white)}
.gs-tabs{display:flex;gap:6px;padding:5px;border-radius:12px;background:var(--deep);border:1px solid var(--line)}
.gs-tabs button{min-height:44px;padding:0 18px;border:0;border-radius:9px;background:transparent;color:#c9cdd8;font:700 14px Inter,sans-serif;cursor:pointer}
.gs-tabs button.on{background:var(--gold);color:#151515}
.gs-bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:16px}
.gs-bar button{min-height:44px;padding:0 18px;border-radius:99px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#c9cdd8;font:700 14px Inter,sans-serif;cursor:pointer}
.gs-bar button.on{background:#f3f1e9;color:#151515;border-color:#f3f1e9}
.gs-msg{margin-left:auto;font-size:13px;font-weight:600}
.gs-sec{margin:18px 0 10px;font-size:12px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:var(--teal)}
.gs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(290px,100%),1fr));gap:10px}
.gs-card{display:flex;align-items:center;gap:12px;padding:14px;border-radius:14px;background:var(--deep);border:1px solid var(--line);min-width:0}
.gs-card.on{border-color:rgba(91,216,138,.4)}.gs-card.off{border-color:rgba(226,104,95,.55);background:rgba(226,104,95,.1)}
.gs-ic{font-size:26px;line-height:1}.gs-card.off .gs-ic{opacity:.55}
.gs-tx{flex:1;min-width:0;display:grid;gap:3px}.gs-tx b{font-size:15px;color:var(--white)}.gs-tx small{font-size:12px;line-height:1.4;color:#a9aebd}
.gs-tx a{font-size:12px;color:var(--gold);text-decoration:none}.gs-tx a:hover{text-decoration:underline}
.gs-sw{position:relative;flex:0 0 auto;width:84px;height:44px;padding:0;border:0;border-radius:99px;background:#3a3f50;color:#fff;font:800 13px Inter,sans-serif;cursor:pointer}
.gs-sw i{position:absolute;top:5px;left:5px;width:34px;height:34px;border-radius:50%;background:#fff;transition:left .15s}
.gs-sw span{position:absolute;top:14px;left:44px}
.gs-sw.on{background:#5bd88a;color:#0b2415}.gs-sw.on i{left:45px}.gs-sw.on span{left:16px}
.gs-sw.off{background:#b5443c}.gs-sw:disabled{opacity:.55;cursor:wait}
.gs-sw:focus-visible,.gs-tabs button:focus-visible,.gs-bar button:focus-visible,.gs-dlg button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.gs-ov{position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(5,6,10,.78)}
.gs-dlg{width:100%;max-width:420px;padding:24px;border-radius:18px;background:#1d2130;border:1px solid rgba(255,255,255,.14);display:grid;gap:12px;color:#f3f1e9}
.gs-dlg b{font-size:20px}.gs-dlg p{margin:0;font-size:14px;line-height:1.55;color:#c9cdd8}
.gs-dlg div{display:flex;gap:10px;margin-top:6px}
.gs-dlg button{flex:1;min-height:48px;border-radius:10px;border:1px solid rgba(255,255,255,.2);background:transparent;color:#f3f1e9;font:800 14px Inter,sans-serif;cursor:pointer}
.gs-dlg .yes{border:0;background:#5bd88a;color:#0b2415}.gs-dlg .no{border:0;background:#b5443c;color:#fff}
@media (prefers-reduced-motion:reduce){.gs-sw i{transition:none}}`;
document.head.appendChild(css);

const headHtml = hol => `<div class="gs-head"><h2>Game Settings</h2><div class="gs-tabs">
  <button type="button" class="${hol ? '' : 'on'}" aria-pressed="${!hol}" onclick="switchAdminTab('gsettings')">🎮 Turn games on / off</button>
  <button type="button" class="${hol ? 'on' : ''}" aria-pressed="${!!hol}" onclick="switchAdminTab('holidays')">🎌 Holidays</button></div></div>`;

function inject(){
  const bar = document.querySelector('#screen-admin .tab-bar');
  if(bar && !bar.querySelector('[data-tab="gsettings"]')){
    const b = document.createElement('button'); b.className = 'tab-btn'; b.dataset.tab = 'gsettings'; b.setAttribute('onclick', "switchAdminTab('gsettings')");
    b.innerHTML = '⚙️ GAME SETTINGS <span id="gsMenuCount" style="display:none"></span>'; bar.prepend(b);
  }
  const at = document.querySelector('#screen-admin .tab-content');
  if(at && !document.getElementById('tab-gsettings')){
    const d = document.createElement('div'); d.className = 'tab-content'; d.id = 'tab-gsettings'; d.innerHTML = headHtml(false) + '<div id="gsRoot"></div>'; at.before(d);
  }
  const h = document.getElementById('tab-holidays');
  if(h && !h.querySelector('.gs-head')) h.insertAdjacentHTML('afterbegin', headHtml(true));
}
function card(x){
  const s = ST[x.k], known = s && !s.err, cls = !known ? '' : s.on ? 'on' : 'off';
  const note = !s ? 'Checking…' : s.err ? '⚠ ' + s.err : s.busy ? 'Saving…' : s.note || (s.on ? x.t : x.f);
  return `<div class="gs-card ${cls}"><span class="gs-ic" aria-hidden="true">${x.i}</span>
    <div class="gs-tx"><b>${esc(x.n)}</b><small>${esc(note)}</small><a href="#" onclick="switchAdminTab('${x.tab}');return false" aria-label="More settings for ${esc(x.n)}">More settings</a></div>
    <button type="button" class="gs-sw ${cls}" role="switch" aria-checked="${!!(known && s.on)}" aria-label="${esc(x.n)}" data-gs="${x.k}" ${!known || s.busy ? 'disabled' : ''} onclick="gsAsk('${x.k}')"><i></i><span>${!known ? '…' : s.on ? 'ON' : 'OFF'}</span></button></div>`;
}
function render(){
  const known = GAMES.filter(x => ST[x.k] && !ST[x.k].err), off = known.filter(x => !ST[x.k].on), on = known.filter(x => ST[x.k].on);
  const c = document.getElementById('gsMenuCount'); if(c){ c.textContent = off.length + ' OFF'; c.style.display = off.length ? '' : 'none'; }
  menuChips();
  const el = document.getElementById('gsRoot'); if(!el) return;
  const act = document.activeElement, focus = act && el.contains(act) && act.dataset ? act.dataset.gs || act.dataset.gf : '';
  const show = S.filter === 'on' ? on : S.filter === 'off' ? off : GAMES;
  const f = (k, l) => `<button type="button" data-gf="f-${k}" class="${S.filter === k ? 'on' : ''}" aria-pressed="${S.filter === k}" onclick="gsFilter('${k}')">${l}</button>`;
  el.innerHTML = `<div class="gs-bar">${f('all', `All ${GAMES.length}`)}${f('on', `🟢 ON ${on.length}`)}${f('off', `🔴 OFF ${off.length}`)}
      <button type="button" data-gf="f-re" onclick="gsReload()" ${S.loading ? 'disabled' : ''}>${S.loading ? 'Checking…' : '↻ Refresh'}</button>
      <span class="gs-msg" role="status" style="color:${S.ok ? 'var(--success)' : '#ff9f96'}">${esc(S.msg)}</span></div>` +
    (['Big games', 'Mini games'].map(g => { const L = show.filter(x => x.g === g); return L.length ? `<div class="gs-sec">${g}</div><div class="gs-grid">${L.map(card).join('')}</div>` : ''; }).join('') || '<div class="panel"><div class="empty-state">Nothing here right now.</div></div>');
  if(focus){ const t = el.querySelector(`[data-gs="${focus}"],[data-gf="${focus}"]`); if(t) t.focus(); }
}
// OFF tag beside each game in the side menu. Tabs with two games show it only when both are off.
function menuChips(){
  const tabs = {}; GAMES.forEach(x => { if(x.k !== 'raid') (tabs[x.tab] = tabs[x.tab] || []).push(x); });
  Object.keys(tabs).forEach(t => {
    const b = document.querySelector(`#screen-admin .tab-bar .tab-btn[data-tab="${t}"]`); if(!b) return;
    const off = tabs[t].every(x => ST[x.k] && !ST[x.k].err && !ST[x.k].on), chip = b.querySelector('.gs-off');
    if(off && !chip) b.insertAdjacentHTML('beforeend', '<span class="gs-off">OFF</span>'); else if(!off && chip) chip.remove();
  });
}

// ── actions ────────────────────────────────────────────────────────────────
window.gsFilter = k => { S.filter = k; render(); };
window.gsReload = () => { S.msg = ''; loadAll(); };
function closeAsk(){ const o = document.getElementById('gsAsk'); if(o) o.remove(); const k = S.ask; S.ask = null; const b = document.querySelector(`[data-gs="${k}"]`); if(b) b.focus(); }
window.gsAsk = k => {
  const x = byKey(k), s = ST[k]; if(!x || !s || s.err || s.busy || S.ask) return;
  S.ask = k; const to = !s.on, o = document.createElement('div'); o.id = 'gsAsk'; o.className = 'gs-ov';
  o.innerHTML = `<div class="gs-dlg" role="dialog" aria-modal="true" aria-labelledby="gsAskT"><b id="gsAskT">Turn ${esc(x.n)} ${to ? 'ON' : 'OFF'}?</b>
    <p>${esc(to ? (x.up || 'Players can use it within about a minute.') : x.w)}</p><div><button type="button" data-x="0">Cancel</button><button type="button" data-x="1" class="${to ? 'yes' : 'no'}">Yes, turn ${to ? 'ON' : 'OFF'}</button></div></div>`;
  o.addEventListener('click', e => { if(e.target === o) return closeAsk(); const b = e.target.closest('[data-x]'); if(!b) return; closeAsk(); if(b.dataset.x === '1') flip(x, to); });
  o.addEventListener('keydown', e => { if(e.key === 'Escape') return closeAsk(); if(e.key === 'Tab'){ e.preventDefault(); const L = o.querySelectorAll('button'); (document.activeElement === L[0] ? L[1] : L[0]).focus(); } });
  document.body.appendChild(o); o.querySelector('button').focus();
};
async function flip(x, to){
  const was = ST[x.k]; ST[x.k] = Object.assign({}, was, { busy:true }); S.msg = ''; render();
  let err = '';
  try { const j = await x.api.set(to); if(!j || !j.ok) err = (j && j.error) || 'Not saved.'; } catch(e){ err = e.message || 'Not saved.'; }
  await read(x, true);                                            // show what the server says, not what we hoped
  const now = ST[x.k];
  if(!err && now.err) err = 'Saved, but I could not confirm it. Tap Refresh.';
  if(!err && now.on !== to) err = 'The server did not keep the change.';
  S.ok = !err; S.msg = err ? `⚠ ${x.n}: ${err}` : `✓ ${x.n} is now ${to ? 'ON' : 'OFF'}`;
  if(!err){ if(typeof adminLog === 'function') adminLog(`${x.i} ${x.n} turned ${to ? 'ON' : 'OFF'}.`, 'ok'); if(typeof loadGamesConfig === 'function') loadGamesConfig(); }
  render();
}

// ── wire up ────────────────────────────────────────────────────────────────
inject(); render();
const _sw = window.switchAdminTab;
window.switchAdminTab = function(name){
  const r = _sw.apply(this, arguments);
  if(name === 'holidays'){ const b = document.querySelector('.tab-btn[data-tab="gsettings"]'); if(b) b.classList.add('active'); }
  if(name === 'gsettings'){ S.msg = ''; loadAll(); }
  return r;
};
// Load once after admin login so the menu shows what is OFF right away
setInterval(() => { inject(); if(pin() && !S.at) loadAll(); if(!pin() && S.at){ S.at = 0; Object.keys(ST).forEach(k => delete ST[k]); render(); } }, 2000);
})();
