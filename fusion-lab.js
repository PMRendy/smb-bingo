// ═══════════════════════════════════════════════════════════════════════════
//  fusion-lab.js — 🧪 Bayani Fusion Lab · SMB Game Portal
//  v1 · 2026-11-29 · load AFTER bingo-extras.js
//  Backend: bingo-games action "fusion" (see FUSION_HANDOFF.md). Until it is deployed the
//  player tab shows a "Coming soon" preview and the admin tab says "waiting for backend".
//
//  Player side (🧪 Fusion Lab tab + a card in My Pets):
//   • Fuse 2 Lv 50+ pets (any species; same species → 2-Headed) for 150 🪙 + 4 catalysts.
//     Both parents are consumed. The pod incubates for 5 WORKING shifts (art time), then hatches.
//   • 1 fused pet per player, takes 2 pet slots. 2 random abilities, once per game.
//   • No passive drop: feed (3 🪙) to earn 5 + tier + streak + games played, capped at 25/day.
//   • Star tiers ★2 100 / ★3 200, re-roll 50, Pet Race coach.
//   • Retire: sell (25/40/60 by tier) · trade + 50 🪙 for 5 Blackout Cards (once) ·
//     Sir Rendy's Money Wheel (money-wheel.js; requirements shown here, spin happens in its tab).
//  Catalysts are vouchers (kinds cat_bone / cat_scale / cat_medal / cat_permit), so the Park
//  loot table, the Raid chest table and admin 🎁 Give voucher can hand them out today.
//  BINGO abilities run through bingo-extras.js power-ups (free use). Server decides everything.
// ═══════════════════════════════════════════════════════════════════════════
(function(){
'use strict';
if(typeof GP_TITLES === 'undefined' || typeof gpGo !== 'function' || typeof GAMES_URL === 'undefined') return;

const esc = s => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])));
const me = () => (typeof currentPlayer !== 'undefined' && currentPlayer) ? currentPlayer : null;
const SP = id => (typeof petSpecies === 'function' ? petSpecies(id) : [id, id, '🐾']);
const bal = () => Number(typeof _myTokenBalance !== 'undefined' ? _myTokenBalance : 0) || 0;

// ── catalog ────────────────────────────────────────────────────────────────
const CATS = [
  { k:'cat_bone',   ic:'🦴', n:'Mystic Bone', src:'Found by pets in Bayani Park' },
  { k:'cat_scale',  ic:'🐉', n:'Boss Scale',  src:'Boss Raid Mystery Chest' },
  { k:'cat_medal',  ic:'🏅', n:'Race Medal',  src:'Finish top 5 in a Pet Race' },
  { k:'cat_permit', ic:'📜', n:'Lab Permit',  src:'Bayani City season top 3' },
];
window.FUSION_VKINDS = CATS.map(c => [c.k, `${c.ic} ${c.n} (Fusion catalyst)`]);
window.FUSION_CATS = CATS;
const ABIL = {
  b_wild:   { g:'BINGO',       ic:'⭐', n:'Palit Numero',    d:'One free Wild Daub: mark any number on your card.', pup:'wild' },
  b_bantay: { g:'BINGO',       ic:'🛡️', n:'Libreng Bantay',  d:'One free Bantay: shows the drawn numbers you missed.', pup:'bantay' },
  b_doble:  { g:'BINGO',       ic:'✖️2', n:'Libreng Doble',   d:'One free Doble: your next Hula ng Bola pays 2×.', pup:'doble' },
  r_burst:  { g:'Pet Race',    ic:'💨', n:'Speed Burst',     d:'Your coached pet gets a burst on one leg.' },
  r_shield: { g:'Pet Race',    ic:'🧤', n:'Sabotage Shield', d:'Blocks the next sabotage on your coached pet.' },
  c_roll:   { g:'Bayani City', ic:'🎲', n:'Extra Roll',      d:'+1 dice roll this shift.' },
  c_rent:   { g:'Bayani City', ic:'🏷️', n:'Rent Discount',   d:'Pay 25% less on your next rent hit.' },
  p_double: { g:'Park / Raid', ic:'💥', n:'Double Hit',      d:'One raid attack does double damage at normal cost.' },
  p_combo:  { g:'Park / Raid', ic:'💞', n:'Free Combo',      d:'One Bestie/Sweetheart combo without the 2× cost.' },
};
const GCOL = { 'BINGO':'gold', 'Pet Race':'cyan', 'Bayani City':'green', 'Park / Raid':'pink' };
const DEF = { on:false, beta:'', unlockLv:50, fuseCost:150, rerollCost:50, shifts:5, feedFee:3, feedDrop:5,
  tier2:100, tier3:200, tierBonus2:2, tierBonus3:4, streakAt:5, streakBonus:3, useBonus:1, dropCap:25,
  sell1:25, sell2:40, sell3:60, tradeFee:50, tradeCards:5, wheelFee:100, wheelTier:3, wheelStreak:10, wheelGames:3,
  abil:{ b_wild:true, b_bantay:true, b_doble:true } };

// ── state ──────────────────────────────────────────────────────────────────
const F = { data:null, off:false, at:0, busy:false, msg:'', ok:true, pick:[], fetching:false, pid:undefined, authErr:'' };
const cfg = () => Object.assign({}, DEF, (F.data && F.data.settings) || {});
const myFusion = () => (F.data && F.data.me && F.data.me.fusion) || null;
const myPets = () => { const m = me(); return m ? ((DB.pets || {})[m.id] || []).filter(p => p && p.status === 'alive') : []; };
const catCount = k => { const m = me(); return m ? ((DB.vouchers || {})[m.id] || []).filter(v => v && v.kind === k).reduce((a, v) => a + (Number(v.uses) || 1), 0) : 0; };
function isBeta(){ const m = me(), b = String(cfg().beta || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean); return !!(m && b.includes(String(m.name || '').toLowerCase())); }
function status(){ if(!F.data) return F.off ? 'soon' : 'loading'; if(F.off) return 'soon'; if(!(cfg().on || isBeta())) return 'soon'; return F.data.needLogin ? 'login' : 'live'; }

// ── sign-in: personal Fusion PIN, all inside the game app ─────────────────
// The player creates a 4–6 digit Fusion PIN once; the server checks it and returns a shift-long
// session token. Every player op sends that token; the server only acts for the matching player.
const TOK_KEY = pid => 'fzTok:' + pid;
const tokGet = pid => { try { return sessionStorage.getItem(TOK_KEY(pid)) || ''; } catch(e){ return ''; } };
const tokSet = (pid, t) => { try { t ? sessionStorage.setItem(TOK_KEY(pid), t) : sessionStorage.removeItem(TOK_KEY(pid)); } catch(e){} };
async function api(body){
  const m = me(); if(!m || !m.id) return { ok:false, error:'Login first.' };
  const pid = m.id;
  try {
    const r = await fetch(GAMES_URL, { method:'POST', headers:{ 'Content-Type':'application/json' }, cache:'no-store',
      body: JSON.stringify(Object.assign({ action:'fusion', playerId:pid, playerName:m.name || '', token:tokGet(pid) }, body)),
      signal: AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined });
    const j = await r.json().catch(() => null);
    if(!j || typeof j.ok !== 'boolean') return { ok:false, error: r.ok ? 'Could not confirm. Refresh the Lab before retrying.' : 'offline' };
    if(j.auth) tokSet(pid, '');                      // token missing/expired/revoked → ask for the PIN again
    if(!me() || me().id !== pid) return { ok:false, error:'Player changed. Open the Lab again.' };
    return j;
  } catch(e){ return { ok:false, error:'Could not confirm. Refresh the Lab before retrying.' }; }
}
function samePlayer(){ // never show one player's Fusion view to another
  const m = me(), id = m ? m.id : null;
  if(F.pid !== id){ F.pid = id; F.data = null; F.off = false; F.authErr = ''; F.pick = []; F.msg = ''; }
}
async function load(force){
  samePlayer();
  if(!me() || F.fetching) return;
  if(!force && F.data && Date.now() - F.at < 20000) return render();
  F.fetching = true;
  const j = await api({ op:'state' });
  F.fetching = false; F.at = Date.now();
  if(j && j.ok){ F.data = j; F.off = false; F.authErr = ''; absorb(j); }
  else if(j && j.auth){ F.data = { ok:true, needLogin:true, pinSet:!!j.pinSet, settings: j.settings || (F.data && F.data.settings) || {}, me:{} }; F.off = false; F.authErr = j.error || ''; }
  else { F.data = null; F.off = true; F.authErr = ''; }
  render(); badges();
}
function absorb(j){
  if(!F.data) F.data = { ok:true, settings:{}, me:{} };
  if(j.me) F.data.me = j.me;
  if(Array.isArray(j.pets)){ const m = me(); if(m){ DB.pets = DB.pets || {}; DB.pets[m.id] = j.pets; } }
  if(Array.isArray(j.vouchers)){ const m = me(); if(m){ DB.vouchers = DB.vouchers || {}; DB.vouchers[m.id] = j.vouchers; } }
  if(j.tokens !== undefined && j.tokens !== null){ try { _myTokenBalance = j.tokens; } catch(e){} }
}
async function act(op, extra, okMsg){
  if(F.busy) return null;
  F.busy = true; F.msg = ''; render();
  const j = await api(Object.assign({ op }, extra || {}));
  F.busy = false;
  if(j && j.ok){ absorb(j); F.ok = true; F.msg = typeof okMsg === 'function' ? okMsg(j) : (okMsg || ''); }
  else { F.ok = false; F.msg = (j && j.error) || 'Something went wrong. Refresh the Lab before retrying.'; setTimeout(() => load(true), 300); }
  try { if(typeof refreshTokenBalance === 'function') refreshTokenBalance(); } catch(e){}
  try { if(typeof renderBingoPetsPanel === 'function') renderBingoPetsPanel(); } catch(e){}
  try { if(typeof window.renderVouchers === 'function') window.renderVouchers(); } catch(e){}
  render(); badges();
  return j;
}

// ── art ────────────────────────────────────────────────────────────────────
// Real art: fused_<a>_<b>.gif (species sorted A→Z) or twohead_<species>.gif. Until it exists
// the pet shows a split placeholder (left half of A + right half of B, or two mirrored copies).
const artFile = (a, b) => a === b ? `twohead_${a}.gif` : `fused_${[a, b].sort().join('_')}.gif`;
const adultSrc = sp => (typeof petAdultSrc === 'function' ? petAdultSrc(sp) : `adult_${sp}.gif`);
function fuseImg(a, b, cls){
  const twin = a === b;
  return `<span class="fz-img ${twin ? 'twin' : ''} ${cls || ''}">
    <img class="${twin ? 't1' : 'a'}" src="${adultSrc(a)}" alt=""><img class="${twin ? 't2' : 'b'}" src="${adultSrc(b)}" alt="">
    <img class="art" src="${artFile(a, b)}" alt="" onload="this.parentNode.classList.add('has-art')" onerror="this.remove()"></span>`;
}
const fusedName = (a, b) => { if(a === b) return `2-Headed ${SP(a)[1]}`; const A = SP(a)[1], B = SP(b)[1]; return A.slice(0, Math.ceil(A.length / 2)) + B.slice(Math.floor(B.length / 2)).toLowerCase(); };
const stars = t => [1, 2, 3].map(i => `<span class="${i <= t ? '' : 'off'}">★</span>`).join('');

// ── drop math (display only; the server computes the real number) ──────────
function dropPreview(f){
  const c = cfg(); if(!f) return 0;
  return Math.min(c.dropCap, c.feedDrop + (f.tier === 2 ? c.tierBonus2 : f.tier === 3 ? c.tierBonus3 : 0) + ((f.streak || 0) + 1 >= c.streakAt ? c.streakBonus : 0) + (f.usesSinceFeed || 0) * c.useBonus);
}

// ═════════════════════ STYLES ═════════════════════
const css = document.createElement('style');
css.textContent = `
.fz-wrap{display:grid;gap:16px;min-width:0}
.fz-head{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.fz-head h2{margin:0;font-size:19px;color:var(--white)}.fz-head p{margin:2px 0 0;color:var(--muted);font-size:13px}
.fz-tag{display:inline-block;font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:3px 9px;border-radius:99px;background:rgba(167,123,255,.18);color:#c9b2ff}
.fz-pill{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;padding:3px 8px;border-radius:99px;background:rgba(255,255,255,.07);color:var(--muted)}
.fz-pill.gold{background:rgba(227,166,62,.15);color:var(--gold)}.fz-pill.violet{background:rgba(167,123,255,.15);color:#c9b2ff}
.fz-pill.cyan{background:rgba(79,209,197,.14);color:#6fe0d5}.fz-pill.green{background:rgba(91,216,138,.14);color:#7fe3a5}
.fz-pill.pink{background:rgba(255,92,154,.14);color:#ff8fbb}.fz-pill.red{background:rgba(229,72,77,.15);color:#ff8f8f}
.fz-sub{color:var(--muted);font-size:12.5px;line-height:1.5}
.fz-sec{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:14px 0 8px}
.fz-meter{height:10px;border-radius:99px;background:var(--card-bg,#0f121a);overflow:hidden;box-shadow:inset 0 0 0 1px var(--line)}
.fz-meter i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#E3A63E,#F5C76A);transition:width .4s}
.fz-meter.v i{background:linear-gradient(90deg,#A77BFF,#4FD1C5)}
.fz-lab{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr) auto minmax(0,1fr);gap:10px;align-items:center}
.fz-slot{border-radius:14px;min-height:180px;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:10px;text-align:center;box-shadow:inset 0 0 0 2px var(--line);background:var(--card-bg)}
.fz-slot.on{box-shadow:inset 0 0 0 2px #A77BFF}.fz-slot.res{box-shadow:inset 0 0 0 2px rgba(227,166,62,.7)}
.fz-slot>img{width:100px;height:100px;object-fit:contain;image-rendering:pixelated}
.fz-slot b{color:var(--white);margin-top:4px}.fz-q{font-size:44px;font-weight:800;color:var(--line)}
.fz-op{font-size:22px;font-weight:800;color:var(--muted)}
.fz-img{position:relative;display:inline-block;width:110px;height:110px;flex:0 0 auto}
.fz-img img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated}
.fz-img .a{clip-path:inset(0 50% 0 0)}.fz-img .b{clip-path:inset(0 0 0 50%)}
.fz-img:not(.twin):not(.has-art)::after{content:"";position:absolute;left:50%;top:8%;bottom:8%;width:2px;transform:translateX(-1px);background:linear-gradient(#A77BFF,#E3A63E);box-shadow:0 0 10px #A77BFF}
.fz-img .t1{transform:translateX(-17%) scaleX(-1) scale(.86);transform-origin:50% 80%}.fz-img .t2{transform:translateX(17%) scale(.86);transform-origin:50% 80%}
.fz-img .art{display:none}.fz-img.has-art img{display:none}.fz-img.has-art .art{display:block}
.fz-img.glow{filter:drop-shadow(0 0 10px rgba(167,123,255,.6))}
.fz-img.big{width:150px;height:150px}.fz-img.sm{width:40px;height:40px}.fz-img.md{width:64px;height:64px}
.fz-img.sil{filter:brightness(0) drop-shadow(0 0 6px #A77BFF);opacity:.75}
.fz-pick{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:8px}
.fz-pet{all:unset;box-sizing:border-box;cursor:pointer;text-align:center;border-radius:12px;padding:8px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line);position:relative}
.fz-pet img{width:58px;height:58px;object-fit:contain;image-rendering:pixelated}
.fz-pet b{display:block;font-size:13px;color:var(--white)}.fz-pet small{display:block;font-size:11px;color:var(--muted)}
.fz-pet.sel{box-shadow:inset 0 0 0 2px #A77BFF}.fz-pet[disabled]{opacity:.4;cursor:not-allowed}
.fz-pet .fz-pill{position:absolute;top:5px;right:5px;padding:2px 6px;font-size:10px}
.fz-cats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.fz-cat{display:flex;gap:10px;align-items:center;border-radius:12px;padding:10px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line)}
.fz-cat.ok{box-shadow:inset 0 0 0 1px rgba(91,216,138,.5)}.fz-cat.miss{opacity:.85;box-shadow:inset 0 0 0 1px rgba(229,72,77,.4)}
.fz-cat .ic{font-size:24px}.fz-cat b{font-size:13px;color:var(--white)}.fz-cat small{display:block;font-size:11px;color:var(--muted)}
.fz-incub{display:flex;gap:16px;align-items:center;flex-wrap:wrap;border-radius:14px;padding:14px;background:rgba(167,123,255,.07);box-shadow:inset 0 0 0 1px rgba(167,123,255,.4)}
.fz-pod{width:120px;height:140px;border-radius:60px 60px 40px 40px;display:flex;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 40%,rgba(79,209,197,.35),rgba(167,123,255,.15) 60%,transparent 70%);box-shadow:inset 0 0 0 2px rgba(167,123,255,.5);animation:fzBob 2.4s ease-in-out infinite}
@keyframes fzBob{50%{transform:translateY(-6px)}}
.fz-fp{display:grid;grid-template-columns:240px minmax(0,1fr);gap:16px}
.fz-card{text-align:center;border-radius:16px;padding:16px;background:radial-gradient(circle at 50% 30%,rgba(167,123,255,.25),transparent 65%),var(--card-bg);box-shadow:inset 0 0 0 1px rgba(167,123,255,.6)}
.fz-card h3{margin:8px 0 0;font-size:19px;color:var(--white)}
.fz-stars{color:var(--gold);font-size:20px;letter-spacing:2px}.fz-stars .off{color:var(--line)}
.fz-abil{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.fz-ab{border-radius:12px;padding:12px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line)}
.fz-ab .t{display:flex;justify-content:space-between;gap:6px;align-items:center;font-weight:700;color:var(--white)}
.fz-ab p{margin:4px 0 0;color:var(--muted);font-size:12px;line-height:1.45}
.fz-ab.used{opacity:.55}
.fz-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.fz-stat{border-radius:12px;padding:12px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line)}
.fz-stat .k{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.fz-stat .v{font-size:20px;font-weight:800;color:var(--white);margin-top:3px}
.fz-exits{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.fz-exit{display:flex;flex-direction:column;gap:7px;border-radius:14px;padding:14px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line)}
.fz-exit h4{margin:0;font-size:14px;color:var(--white)}.fz-exit .pr{font-weight:800;color:var(--gold)}
.fz-exit.locked{box-shadow:inset 0 0 0 1px var(--line);border:1px dashed var(--line)}
.fz-req{font-size:12px;color:var(--muted)}.fz-req.ok{color:var(--success,#5BD88A)}
.fz-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.fz-msg{font-size:13px;font-weight:600;margin-top:10px}
.fz-coach{display:flex;gap:12px;align-items:center;flex-wrap:wrap;border-radius:12px;padding:12px;margin-top:12px;background:rgba(79,209,197,.07);box-shadow:inset 0 0 0 1px rgba(79,209,197,.35)}
.fz-coach select{width:auto;margin:0}
.fz-mini{display:flex;gap:12px;align-items:center;margin-top:12px;padding:10px 12px;border-radius:12px;background:rgba(167,123,255,.08);box-shadow:inset 0 0 0 1px rgba(167,123,255,.4);cursor:pointer}
.fz-mini b{color:var(--white)}
.fz-art{width:100%;border-collapse:collapse;font-size:12.5px}.fz-art th,.fz-art td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:left}
.fz-art th{font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em}
.fz-bar{display:flex;align-items:center;gap:8px;margin:6px 0}.fz-bar span{width:150px;font-size:12px;color:var(--muted)}.fz-bar .fz-meter{flex:1}.fz-bar b{width:64px;text-align:right}
.fz-flash{position:fixed;inset:0;pointer-events:none;background:radial-gradient(circle,rgba(167,123,255,.55),transparent 60%);opacity:0;transition:opacity .5s;z-index:9999}.fz-flash.on{opacity:1}
@media(max-width:860px){.fz-lab{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}.fz-lab .fz-op{display:none}.fz-lab .res{grid-column:1/-1}
  .fz-fp{grid-template-columns:minmax(0,1fr)}.fz-exits,.fz-stats{grid-template-columns:minmax(0,1fr)}.fz-cats{grid-template-columns:repeat(2,minmax(0,1fr))}.fz-abil{grid-template-columns:minmax(0,1fr)}}
`;
document.head.appendChild(css);
const flashEl = document.createElement('div'); flashEl.className = 'fz-flash'; document.body.appendChild(flashEl);
const boom = () => { flashEl.classList.add('on'); setTimeout(() => flashEl.classList.remove('on'), 650); };

// ═════════════════════ PLAYER SIDE ═════════════════════
GP_TITLES.fusion = 'Bayani Fusion Lab';
function injectPlayer(){
  const nav = document.getElementById('gpNav');
  if(nav && !nav.querySelector('[data-v="fusion"]')){
    const b = document.createElement('button'); b.className = 'sub'; b.dataset.v = 'fusion'; b.setAttribute('onclick', "gpGo('fusion')");
    b.innerHTML = '🧪 Fusion Lab <span class="gp-cnt" id="gpCntFusion"></span>';
    // lives in the Store group, right after Shop / Avatar Studio
    const after = nav.querySelector('[data-v="avatar"]') || nav.querySelector('[data-v="shop"]');
    after ? after.after(b) : nav.appendChild(b);
  }
  const games = document.querySelector('#gpv-player .gp-games');
  if(games && !document.getElementById('gpTileFusion')){
    const d = document.createElement('div'); d.className = 'gp-game'; d.setAttribute('onclick', "gpGo('fusion')");
    d.innerHTML = '<span class="ic">🧪</span><b>Fusion Lab</b><span class="gp-left" id="gpTileFusion">Coming soon</span>';
    const shop = Array.from(games.children).find(x => (x.getAttribute('onclick') || '').includes("'shop'"));
    shop ? shop.after(d) : games.appendChild(d);
  }
  const anyView = document.querySelector('.gp-view');
  if(anyView && !document.getElementById('gpv-fusion')){
    const s = document.createElement('section'); s.className = 'gp-view'; s.id = 'gpv-fusion'; s.innerHTML = '<div id="fzRoot" class="fz-wrap"></div>';
    anyView.parentNode.appendChild(s);
  }
}
function badges(){
  const st = status(), f = myFusion();
  const txt = st !== 'live' ? 'Soon' : f ? (f.status === 'pod' ? `🥚${f.shiftsLeft}` : '🧬') : 'Open';
  const c = document.getElementById('gpCntFusion'); if(c) c.textContent = txt;
  const t = document.getElementById('gpTileFusion');
  if(t) t.textContent = st !== 'live' ? 'Coming soon' : f ? (f.status === 'pod' ? `Hatches in ${f.shiftsLeft} shift${f.shiftsLeft === 1 ? '' : 's'}` : `${f.name} ★${f.tier}`) : 'Fuse two Lv 50 pets';
}
const viewOn = () => typeof _gpView !== 'undefined' && _gpView === 'fusion';

function render(){
  samePlayer();
  const root = document.getElementById('fzRoot'); if(!root) return;
  const st = status();
  if(st === 'loading'){ root.innerHTML = '<div class="gp-card"><div class="empty-state">Loading Fusion Lab…</div></div>'; return; }
  if(st === 'soon'){ root.innerHTML = soonHtml(); return; }
  if(st === 'login'){ // don't wipe a PIN the player is typing when the 15 s refresh runs
    const typing = ['fzPin1', 'fzPin2'].some(id => { const el = document.getElementById(id); return el && (el.value || document.activeElement === el); });
    if(typing && !F.forcePin) return;
    F.forcePin = false; root.innerHTML = pinHtml(); return; }
  const f = myFusion();
  root.innerHTML = headHtml() + (!f ? labHtml() : f.status === 'pod' ? podHtml(f) : fusedHtml(f));
}
function headHtml(){
  const c = cfg();
  return `<div class="gp-card"><div class="fz-head"><div><span class="fz-tag">🧪 New</span><h2>Bayani Fusion Lab</h2>
    <p>Fuse two Lv ${c.unlockLv} pets into one stronger pet with 2 game abilities. Same species → 2-Headed.</p></div>
    <div class="fz-row"><span class="fz-pill gold">🪙 ${c.fuseCost} + 4 catalysts</span><span class="fz-pill violet">🥚 ${c.shifts} working shifts</span><span class="fz-pill red">Uses 2 pet slots</span></div></div>
    ${F.msg ? `<div class="fz-msg" style="color:${F.ok ? 'var(--success,#5BD88A)' : 'var(--danger,#ff8f8f)'}">${esc(F.msg)}</div>` : ''}</div>`;
}
function pinHtml(){
  const set = F.data && F.data.pinSet, m = me();
  return `<div class="gp-card" style="max-width:460px"><span class="fz-tag">🔐 Fusion PIN</span>
    <h2 style="margin:6px 0 4px;color:var(--white)">${set ? 'Enter your Fusion PIN' : 'Create your Fusion PIN'}</h2>
    <p class="fz-sub" style="margin:0 0 12px">${set ? `Fusing uses up pets for good, so the Lab asks for your own PIN. Hi ${esc(m ? m.name : '')}!`
      : `Fusing uses up pets for good, so the Lab is protected by a PIN only you know (4–6 digits). Don't use your BINGO login PIN or 1234. You also need the one-time setup code Sir Rendy sends you.`}</p>
    <input id="fzPin1" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="${set ? 'Your Fusion PIN' : 'New PIN'}" style="margin:0 0 8px">
    ${set ? '' : '<input id="fzPin2" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="Type it again" style="margin:0 0 8px"><input id="fzCode" type="text" maxlength="12" autocomplete="off" placeholder="Setup code from Sir Rendy" style="margin:0 0 8px;text-transform:uppercase">'}
    <button class="btn btn-gold" ${F.busy ? 'disabled' : ''} onclick="fzPin(${set ? 'false' : 'true'})">${set ? '🔓 Open the Lab' : '🔐 Save my PIN'}</button>
    ${F.authErr || F.msg ? `<div class="fz-msg" style="color:var(--danger,#ff8f8f)">${esc(F.msg || F.authErr)}</div>` : ''}
    <div class="fz-sub" style="margin-top:10px">${set ? 'Forgot it? Ask Sir Rendy for a new setup code.' : "No code yet? Ask Sir Rendy. You stay signed in on this browser tab for the shift."}</div></div>`;
}
window.fzPin = async create => {
  const p1 = (document.getElementById('fzPin1') || {}).value || '', p2 = (document.getElementById('fzPin2') || {}).value || '';
  const code = ((document.getElementById('fzCode') || {}).value || '').trim().toUpperCase();
  if(create && !/^[A-Z0-9]{6,12}$/.test(code)){ F.msg = 'Type the setup code Sir Rendy sent you.'; F.forcePin = true; return render(); }
  if(!/^\d{4,6}$/.test(p1)){ F.msg = 'Use 4 to 6 digits.'; F.forcePin = true; return render(); }
  if(create && p1 !== p2){ F.msg = "The two PINs don't match."; F.forcePin = true; return render(); }
  if(create && (p1 === '1234' || /^(\d)\1+$/.test(p1))){ F.msg = 'Pick a less obvious PIN.'; F.forcePin = true; return render(); }
  F.busy = true; F.msg = ''; F.forcePin = true; render();
  const j = await api(create ? { op:'pin_set', pin:p1, setupCode:code } : { op:'login', pin:p1 });
  F.busy = false;
  if(j && j.ok && j.token){ const m = me(); if(m) tokSet(m.id, j.token); F.authErr = ''; F.msg = ''; await load(true); }
  else { F.msg = (j && j.error) || 'Could not sign in. Try again.'; F.forcePin = true; render(); }
};
function soonHtml(){
  return `<div class="gp-card"><div class="fz-head"><div><span class="fz-tag">● Coming soon</span><h2>🧪 Bayani Fusion Lab</h2>
    <p>Bring two Lv 50 pets and fuse them into one rare pet with game abilities.</p></div>
    <div style="display:flex;gap:8px;align-items:center">${fuseImg('dog', 'cat', 'glow')}<span class="fz-op">·</span>${fuseImg('cow', 'cow', 'glow')}</div></div>
    <div class="fz-stats" style="margin-top:14px">${[['🧬', 'Any 2 species', 'Mix species for a hybrid. Two of the same species make a 2-Headed pet.'],
      ['⚡', '2 abilities', 'Free power-ups in BINGO and more, once per game.'], ['🧩', 'Catalysts', 'Collect a Mystic Bone, Boss Scale, Race Medal and Lab Permit.']]
      .map(([i, t, d]) => `<div class="fz-stat"><div class="v">${i} <span style="font-size:15px">${t}</span></div><div class="fz-sub">${d}</div></div>`).join('')}</div></div>`;
}
function slotInfo(extraFused){
  const used = myPets().length + (myFusion() || extraFused ? 2 : 0), max = typeof PET_MAX !== 'undefined' ? PET_MAX : 3;
  return { used, max };
}
function labHtml(){
  const c = cfg(), pets = myPets(), P = F.pick.map(id => pets.find(p => p.id === id)).filter(Boolean);
  if(P.length !== F.pick.length) F.pick = P.map(p => p.id);
  const ok = p => Number(p.level || 1) >= c.unlockLv;
  const haveAll = CATS.every(x => catCount(x.k) > 0), poor = bal() < c.fuseCost;
  const slot = (i) => P[i] ? `<div class="fz-slot on"><img src="${adultSrc(P[i].species)}" alt=""><b>${esc(P[i].name || SP(P[i].species)[1])}</b><span class="fz-sub">${SP(P[i].species)[1]} · Lv ${P[i].level || 1}</span></div>`
    : `<div class="fz-slot"><div class="fz-q">?</div><span class="fz-sub">Pick pet #${i + 1}</span></div>`;
  const res = P.length === 2 ? `<div class="fz-slot res">${fuseImg(P[0].species, P[1].species, 'glow')}<b>${esc(fusedName(P[0].species, P[1].species))}</b>
      <span class="fz-sub">${P[0].species === P[1].species ? '<span class="fz-pill gold">Same species → 2-Headed</span><br>' : ''}2 mystery abilities 🎲</span></div>`
    : `<div class="fz-slot res"><div class="fz-q">✦</div><span class="fz-sub">Fusion preview</span></div>`;
  const s = slotInfo();
  const why = poor ? `You need ${c.fuseCost} 🪙.` : !haveAll ? 'You still need all 4 catalysts.' : P.length < 2 ? `Pick two Lv ${c.unlockLv}+ pets.` : `${P.map(p => esc(p.name)).join(' and ')} + 4 catalysts will be used up.`;
  return `<div class="gp-card">
    <div class="fz-lab">${slot(0)}<div class="fz-op">+</div>${slot(1)}<div class="fz-op">=</div>${res}</div>
    <div class="fz-row" style="justify-content:space-between;margin-top:12px"><span class="fz-sub">${why}</span>
      <button class="btn btn-gold" ${P.length !== 2 || !haveAll || poor || F.busy ? 'disabled' : ''} onclick="fzFuse()">🧪 Fuse — ${c.fuseCost} 🪙</button></div>
    <div class="fz-sec">🧩 Fusion catalysts · 1 of each</div>
    <div class="fz-cats">${CATS.map(x => { const n = catCount(x.k); return `<div class="fz-cat ${n ? 'ok' : 'miss'}"><span class="ic">${x.ic}</span><div><b>${x.n}</b> <span class="fz-pill ${n ? 'green' : 'red'}">${n ? '×' + n : 'missing'}</span><small>${x.src}</small></div></div>`; }).join('')}</div>
    <div class="fz-sec">🐾 Pet slots · ${s.used}/${s.max}</div>
    <div class="fz-meter"><i style="width:${Math.min(100, s.used / s.max * 100)}%"></i></div>
    <div class="fz-sub" style="margin-top:4px">A fused pet uses 2 slots. Its two parents free up 2, so your total stays the same.</div>
    <div class="fz-sec">Pick two pets</div>
    ${pets.length ? `<div class="fz-pick">${pets.map(p => { const sel = F.pick.includes(p.id), good = ok(p);
      return `<button class="fz-pet ${sel ? 'sel' : ''}" ${good ? '' : 'disabled'} onclick="fzPick('${esc(p.id)}')"><span class="fz-pill ${good ? 'violet' : ''}">${good ? 'Ready' : '🔒'}</span>
        <img src="${adultSrc(p.species)}" alt="" onerror="this.onerror=null;this.src='${typeof petBabySrc === 'function' ? petBabySrc(p.species) : ''}'"><b>${esc(p.name || SP(p.species)[1])}</b><small>${SP(p.species)[2]} ${SP(p.species)[1]} · Lv ${p.level || 1}</small></button>`; }).join('')}</div>`
      : '<div class="empty-state">You have no pets yet. Hatch and raise pets to Lv ' + c.unlockLv + ' first.</div>'}
  </div>`;
}
function podHtml(f){
  const c = cfg(), total = f.totalShifts || c.shifts, done = Math.max(0, total - (f.shiftsLeft || 0));
  return `<div class="gp-card"><div class="fz-incub">
    <div class="fz-pod">${fuseImg(f.a, f.b, 'md sil')}</div>
    <div style="flex:1;min-width:200px"><b style="font-size:16px;color:var(--white)">🥚 ${esc(f.name)} is incubating</b>
      <div class="fz-sub">from ${esc((f.parents || []).map(p => p.name).join(' + '))}</div>
      <div class="fz-meter v" style="margin:10px 0 6px"><i style="width:${done / total * 100}%"></i></div>
      <div class="fz-sub"><b>${f.shiftsLeft}</b> working shift${f.shiftsLeft === 1 ? '' : 's'} left · hatches on the ${esc(fmtShift(f.hatchShift))} shift · weekends & holidays don't count</div>
      <div class="fz-sub" style="margin-top:6px">Its 2 abilities are revealed when it hatches.</div></div></div></div>`;
}
function fmtShift(iso){ if(!iso) return 'next'; const d = new Date(iso + 'T12:00:00Z'); return d.toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric', timeZone:'UTC' }); }
function fusedHtml(f){
  const c = cfg(), next = f.tier === 1 ? c.tier2 : f.tier === 2 ? c.tier3 : 0;
  const ab = (f.abil || []).map(k => { const a = ABIL[k] || { g:'?', ic:'❔', n:k, d:'' }, used = f.usedThisGame && f.usedThisGame[k];
    return `<div class="fz-ab ${used ? 'used' : ''}"><div class="t"><span>${a.ic} ${esc(a.n)}</span><span class="fz-pill ${GCOL[a.g] || ''}">${a.g}</span></div><p>${esc(a.d)}</p>
      ${a.pup ? '<p style="color:var(--gold)">Use it from the BINGO ⚡ Power-ups box. Not in Blackout games.</p>' : (c.abil[k] ? '' : '<p style="color:var(--danger,#ff8f8f)">Turned off by admin for now.</p>')}</div>`; }).join('');
  const raceAbility = (f.abil || []).some(k => ABIL[k] && ABIL[k].g === 'Pet Race');
  const racers = myPets();
  const dropNow = f.fedToday ? (f.dropToday || 0) : 0, prev = dropPreview(f);
  const sell = f.tier === 3 ? c.sell3 : f.tier === 2 ? c.sell2 : c.sell1;
  const wq = [[f.tier >= c.wheelTier, `Fused pet is ★${c.wheelTier}`], [(f.streak || 0) >= c.wheelStreak, `${c.wheelStreak}-shift care streak (${f.streak || 0}/${c.wheelStreak})`],
    [(f.games || []).length >= c.wheelGames, `Abilities used in ${c.wheelGames} different games (${(f.games || []).length}/${c.wheelGames})`]];
  return `<div class="gp-card"><div class="fz-fp">
      <div class="fz-card">${fuseImg(f.a, f.b, 'big glow')}<h3>${esc(f.name)}</h3><div class="fz-sub">from ${esc((f.parents || []).map(p => p.name).join(' + '))}</div>
        <div class="fz-stars" style="margin-top:6px">${stars(f.tier)}</div>
        <button class="btn btn-gold btn-sm" style="margin-top:10px" ${!next || F.busy || bal() < next ? 'disabled' : ''} onclick="fzTier()">${next ? `⬆ Upgrade to ★${f.tier + 1} — ${next} 🪙` : 'Max tier'}</button>
        <div class="fz-sub" style="margin-top:6px">${f.tier === 1 ? `★2 adds +${c.tierBonus2} to the daily drop` : f.tier === 2 ? `★3 adds +${c.tierBonus3} and counts for the Money Wheel` : `+${c.tierBonus3} daily drop bonus`}</div></div>
      <div><div class="fz-row" style="justify-content:space-between"><b style="color:var(--white)">Abilities <span class="fz-sub" style="font-weight:400">· once per game</span></b>
          <button class="btn btn-outline btn-sm" ${F.busy || bal() < c.rerollCost ? 'disabled' : ''} onclick="fzReroll()">🎲 Re-roll both — ${c.rerollCost} 🪙</button></div>
        <div class="fz-abil" style="margin-top:10px">${ab}</div>
        ${raceAbility ? `<div class="fz-coach"><span style="font-size:26px">📣</span><div style="flex:1;min-width:180px"><b style="color:var(--white)">Pet Race coach</b>
          <div class="fz-sub">Fused pets can't race. Pick one of your racing pets to coach, and the race ability fires once for it each race.</div></div>
          <select onchange="fzCoach(this.value)"><option value="">— no coach —</option>${racers.map(p => `<option value="${esc(p.id)}" ${f.coach === p.id ? 'selected' : ''}>${SP(p.species)[2]} ${esc(p.name)}</option>`).join('')}</select></div>` : ''}
      </div></div></div>
    <div class="gp-card"><div class="fz-row" style="justify-content:space-between"><b style="color:var(--white)">🍖 Today's drop</b><span class="fz-pill">Paused on weekends & holidays</span></div>
      <div class="fz-stats" style="margin-top:10px">
        <div class="fz-stat"><div class="k">Today</div><div class="v">${dropNow} <span class="fz-sub">/ ${c.dropCap}</span></div><div class="fz-meter" style="margin-top:8px"><i style="width:${dropNow / c.dropCap * 100}%"></i></div></div>
        <div class="fz-stat"><div class="k">Care streak</div><div class="v">🔥 ${f.streak || 0}</div><div class="fz-sub">${(f.streak || 0) >= c.streakAt ? `+${c.streakBonus} streak bonus on ✅` : `+${c.streakBonus} bonus at ${c.streakAt} shifts`}</div></div>
        <div class="fz-stat"><div class="k">Abilities used</div><div class="v">${f.usesSinceFeed || 0}</div><div class="fz-sub">+${c.useBonus} on your next feed for each</div></div></div>
      <div class="fz-row" style="margin-top:12px"><button class="btn btn-gold" ${f.fedToday || F.busy || bal() < c.feedFee ? 'disabled' : ''} onclick="fzFeed()">🍖 Feed — ${c.feedFee} 🪙 → +${prev} 🪙 now</button>
        <span class="fz-sub">${f.fedToday ? `Fed this shift ✅ You got ${dropNow} 🪙.` : 'No feed = no drop. Fused pets have no passive drop.'}</span></div>
      <div class="fz-sub" style="margin-top:8px">Drop = feed +${c.feedDrop} · ★2 +${c.tierBonus2} / ★3 +${c.tierBonus3} · ${c.streakAt}+ shift streak +${c.streakBonus} · +${c.useBonus} per ability used · max ${c.dropCap}.</div></div>
    <div class="gp-card"><div class="fz-row" style="justify-content:space-between"><b style="color:var(--white)">Retire your fused pet</b><span class="fz-pill red">Each option removes it so you can fuse again</span></div>
      <div class="fz-exits" style="margin-top:10px">
        <div class="fz-exit"><h4>💰 Sell</h4><div class="fz-sub">The refund depends on star tier.</div><div class="pr">🪙 ${sell} back</div><div class="fz-sub">★1 ${c.sell1} · ★2 ${c.sell2} · ★3 ${c.sell3}</div>
          <button class="btn btn-outline btn-sm" style="margin-top:auto" ${F.busy ? 'disabled' : ''} onclick="fzSell(${sell})">Sell pet</button></div>
        <div class="fz-exit"><h4>🎟️ Blackout Card Trade</h4><div class="fz-sub">Pet + ${c.tradeFee} 🪙 → <b>${c.tradeCards} Blackout Card vouchers</b> (free BINGO cards for Blackout games).</div>
          <div class="pr">${F.data.me.tradedOnce ? 'Already used' : 'One time only'}</div>
          <button class="btn btn-outline btn-sm" style="margin-top:auto" ${F.data.me.tradedOnce || F.busy || bal() < c.tradeFee ? 'disabled' : ''} onclick="fzTrade()">Trade for ${c.tradeCards} cards</button></div>
        <div class="fz-exit ${wq.every(x => x[0]) ? '' : 'locked'}"><h4>💰 Sir Rendy's Money Wheel <span class="fz-pill gold">Monthly</span></h4><div class="fz-sub">Spin for real cash. The pet is used up. Fee ${c.wheelFee} 🪙.</div>
          ${wq.map(([ok, t]) => `<div class="fz-req ${ok ? 'ok' : ''}">${ok ? '✅' : '⬜'} ${t}</div>`).join('')}
          <button class="btn btn-gold btn-sm" style="margin-top:auto" onclick="gpGo('mwheel')">${wq.every(x => x[0]) ? '💰 Go to the Money Wheel' : 'See the Money Wheel'}</button></div></div></div>`;
}

// ── player actions ─────────────────────────────────────────────────────────
window.fzPick = id => {
  if(F.pick.includes(id)) F.pick = F.pick.filter(x => x !== id);
  else if(F.pick.length < 2) F.pick.push(id); else F.pick[1] = id;
  F.msg = ''; render();
};
window.fzFuse = async () => {
  const c = cfg(), pets = myPets(), P = F.pick.map(id => pets.find(p => p.id === id)).filter(Boolean);
  if(P.length !== 2) return;
  if(!confirm(`Fuse ${P[0].name} + ${P[1].name}?\n\n• ${c.fuseCost} SMB Tokens + 1 of each catalyst\n• BOTH pets are used up (this can't be undone)\n• The pod hatches after ${c.shifts} working shifts`)) return;
  const j = await act('fuse', { petA:P[0].id, petB:P[1].id }, j => `🥚 ${j.me && j.me.fusion ? j.me.fusion.name : 'Your pod'} is incubating!`);
  if(j && j.ok){ F.pick = []; boom(); render(); }
};
window.fzFeed = () => act('feed', {}, j => `🍖 Fed! +${(j.me && j.me.fusion && j.me.fusion.dropToday) || 0} 🪙`);
window.fzTier = () => { const f = myFusion(), c = cfg(); if(!f) return; const cost = f.tier === 1 ? c.tier2 : c.tier3;
  if(confirm(`Upgrade ${f.name} to ★${f.tier + 1} for ${cost} SMB Tokens?`)) act('tier', {}, j => `⬆ ${j.me.fusion.name} is now ★${j.me.fusion.tier}!`).then(j => { if(j && j.ok) boom(); }); };
window.fzReroll = () => { const c = cfg();
  if(confirm(`Re-roll BOTH abilities for ${c.rerollCost} SMB Tokens? The new ones are random.`)) act('reroll', {}, '🎲 New abilities rolled!'); };
window.fzCoach = id => act('coach', { petId:id }, id ? '📣 Coach set.' : 'Coach removed.');
window.fzSell = v => { const f = myFusion(); if(!f) return;
  if(confirm(`Sell ${f.name} for ${v} SMB Tokens?\n\nThe fused pet is gone for good.`)) act('sell', {}, j => `💰 Sold for ${j.refund ?? v} 🪙. You can fuse again.`); };
window.fzTrade = () => { const f = myFusion(), c = cfg(); if(!f) return;
  if(confirm(`Trade ${f.name} + ${c.tradeFee} SMB Tokens for ${c.tradeCards} Blackout Card vouchers?\n\nOne time only. The fused pet is gone for good.`)) act('trade', {}, `🎟️ ${c.tradeCards} Blackout Cards added to My Vouchers.`); };

// ── My Pets panel: show the fused pet / pod as a 2-slot card ────────────────
if(typeof renderBingoPetsPanel === 'function'){
  const _rbp = window.renderBingoPetsPanel;
  window.renderBingoPetsPanel = function(){
    const r = _rbp.apply(this, arguments);
    try {
      const host = document.getElementById('bingoPetsPanelContent'), f = myFusion();
      if(host && f && !host.querySelector('.fz-mini')){
        const d = document.createElement('div'); d.className = 'fz-mini'; d.setAttribute('onclick', "gpGo('fusion')");
        d.innerHTML = `${fuseImg(f.a, f.b, 'md' + (f.status === 'pod' ? ' sil' : ' glow'))}<div style="flex:1"><b>${esc(f.name)}</b> <span class="fz-pill violet">Fused · 2 slots</span>
          <div class="fz-sub">${f.status === 'pod' ? `🥚 Incubating · hatches in ${f.shiftsLeft} working shift${f.shiftsLeft === 1 ? '' : 's'}` : `${stars(f.tier)} · ${(f.abil || []).map(k => ABIL[k] ? ABIL[k].n : k).join(' · ')}`}</div></div><span class="fz-sub">Open ›</span>`;
        host.prepend(d);
      }
    } catch(e){}
    return r;
  };
}

// ── API for other modules (bingo-extras power-ups, slot count) ─────────────
window.FUSION_IMG = fuseImg;
window.FUSION = {
  reload(){ return load(true); },
  slotsUsed(){ return myFusion() ? 2 : 0; },
  live(){ samePlayer(); return status() === 'live'; },
  hasFree(pup, g){
    samePlayer(); const f = myFusion(); if(!f || f.status !== 'fused' || !g || !g.id) return false;
    const k = Object.keys(ABIL).find(x => ABIL[x].pup === pup);
    if(!k || !(f.abil || []).includes(k) || cfg().abil[k] === false) return false;
    return !(f.uses && f.uses[k] === String(g.id));
  },
  async freePup(pup, g, blackout){
    if(blackout) return false;
    const k = Object.keys(ABIL).find(x => ABIL[x].pup === pup);
    if(!k || !window.FUSION.hasFree(pup, g)) return false;
    const j = await api({ op:'use', ability:k, ref:String(g.id) });
    if(j && j.ok){ absorb(j); badges(); render(); return true; }
    setTimeout(() => load(true), 300);
    throw new Error(`🧬 Free power-up not confirmed: ${(j && j.error) || 'try again'}. Walang nabawas na tokens.`);
  },
};

// ═════════════════════ ADMIN SIDE ═════════════════════
const FA = { data:null, err:'', msg:'', ok:true, art:{} };
async function adminCall(adminAction, payload){
  try {
    const r = await fetch(GAMES_URL, { method:'POST', headers:{ 'Content-Type':'application/json' },
      body: JSON.stringify({ action:'fusion', op:'admin', pin: typeof _adminPinSession !== 'undefined' ? _adminPinSession : '', adminAction, payload: payload || {} }) });
    const j = await r.json().catch(() => ({}));
    if(!r.ok && !j.error) return { ok:false, error:'offline' };
    return j;
  } catch(e){ return { ok:false, error:'offline' }; }
}
function injectAdmin(){
  const anchor = document.querySelector('.tab-btn[data-tab="park"]') || document.querySelector('.tab-btn[data-tab="petstore"]');
  if(anchor && !document.querySelector('.tab-btn[data-tab="fusion"]')){
    const b = document.createElement('button'); b.className = 'tab-btn'; b.dataset.tab = 'fusion'; b.setAttribute('onclick', "switchAdminTab('fusion')"); b.textContent = '🧪 Fusion Lab'; anchor.after(b);
  }
  const at = document.getElementById('tab-park') || document.getElementById('tab-petstore');
  if(at && !document.getElementById('tab-fusion')){
    const d = document.createElement('div'); d.className = 'tab-content'; d.id = 'tab-fusion'; d.innerHTML = '<div id="fzaRoot"><div class="panel"><div class="empty-state">Loading…</div></div></div>'; at.after(d);
  }
}
if(typeof switchAdminTab === 'function'){
  const _sw = window.switchAdminTab;
  window.switchAdminTab = function(name){ const r = _sw.apply(this, arguments); if(name === 'fusion') faLoad(); return r; };
}
const adminVisible = () => { const t = document.getElementById('tab-fusion'); return !!(t && t.classList.contains('active')); };
async function faLoad(){
  const j = await adminCall('get');
  if(j && j.ok){ FA.data = j; FA.err = ''; } else { FA.err = (j && j.error) || 'offline'; if(!FA.data) FA.data = { ok:true, settings:{}, burn:{}, fusions:[], offline:true }; }
  checkArt(); faRender();
}
function checkArt(){
  (FA.data.fusions || []).forEach(x => { const f = artFile(x.a, x.b); if(FA.art[f] !== undefined) return; FA.art[f] = 'checking';
    const im = new Image(); im.onload = () => { FA.art[f] = true; faRender(); }; im.onerror = () => { FA.art[f] = false; faRender(); }; im.src = f + '?v=' + Date.now(); });
}
const NUMS = [
  ['Fusing', [['unlockLv', 'Unlock level', 'both pets'], ['fuseCost', 'Fusion cost', '🪙'], ['shifts', 'Incubation', 'working shifts'], ['rerollCost', 'Re-roll cost', '🪙 both abilities']]],
  ['Daily drop', [['feedFee', 'Feeding fee', '🪙'], ['feedDrop', 'Feed drop', '🪙 base'], ['dropCap', 'Daily cap', '🪙'], ['useBonus', 'Per ability used', '🪙 on next feed'],
    ['streakAt', 'Streak needed', 'shifts'], ['streakBonus', 'Streak bonus', '🪙']]],
  ['Star tiers', [['tier2', '★2 cost', '🪙'], ['tier3', '★3 cost', '🪙'], ['tierBonus2', '★2 drop bonus', '🪙'], ['tierBonus3', '★3 drop bonus', '🪙']]],
  ['Retire', [['sell1', 'Sell ★1', '🪙 back'], ['sell2', 'Sell ★2', '🪙 back'], ['sell3', 'Sell ★3', '🪙 back'], ['tradeFee', 'Blackout trade fee', '🪙'], ['tradeCards', 'Blackout cards', 'vouchers']]],
  ["Sir Rendy's Money Wheel (spin requirements; prizes are in Admin → 💰 Money Wheel)", [['wheelFee', 'Spin fee', '🪙'], ['wheelTier', 'Min tier', '★'], ['wheelStreak', 'Min streak', 'shifts'], ['wheelGames', 'Games used in', 'different games']]],
];
const BURN = [['fuse', '🧪 Fusions'], ['reroll', '🎲 Re-rolls'], ['feed', '🍖 Feeding fees'], ['tier', '⬆ Tier upgrades'], ['trade', '🎟️ Blackout trades'], ['wheel', '💰 Money Wheel fees']];
function faRender(){
  const root = document.getElementById('fzaRoot'); if(!root || !FA.data) return;
  const j = FA.data, s = Object.assign({}, DEF, j.settings || {}), ab = Object.assign({}, DEF.abil, s.abil || {}), B = j.burn || {};
  const total = BURN.reduce((a, [k]) => a + (Number(B[k]) || 0), 0), refund = Number(B.refund) || 0, out = Number(B.drops) || 0;
  const max = Math.max(1, ...BURN.map(([k]) => Number(B[k]) || 0));
  const off = j.offline || FA.err === 'offline';
  const pods = (j.fusions || []).filter(x => x.status === 'pod'), fused = (j.fusions || []).filter(x => x.status === 'fused');
  const num = ([k, l, h]) => `<div class="pra-f"><label>${l}<small>${h}</small></label><input type="number" min="0" step="1" data-fz="${k}" value="${esc(s[k] ?? '')}"></div>`;
  let h = off ? `<div class="panel" style="border-color:rgba(226,104,95,.5)"><div class="panel-title" style="color:var(--danger)">⚠ Backend not live yet</div>
    <div style="font-size:13px">The <b>fusion</b> action on bingo-games isn't deployed yet, so players see "Coming soon" and saving won't work. It goes live once Viktor follows FUSION_HANDOFF.md.</div></div>` : '';
  h += `<div class="panel"><div class="panel-title">🧪 Bayani Fusion Lab</div>
    <div class="pra-form"><div class="pra-f"><label>Open<small>Off = "Coming soon"</small></label><select data-fz="on" data-t="bool"><option value="true" ${s.on ? 'selected' : ''}>On</option><option value="false" ${!s.on ? 'selected' : ''}>Off</option></select></div>
      <div class="pra-f" style="grid-column:span 2"><label>Beta testers<small>comma-separated player names</small></label><input type="text" maxlength="500" data-fz="beta" data-t="text" value="${esc(s.beta || '')}"></div></div></div>`;
  h += `<div class="panel"><div class="panel-title">🔥 Token burn</div>
    <div class="fz-row" style="gap:22px;margin-bottom:10px"><div><div class="fz-sub">Total burned</div><div style="font-size:28px;font-weight:800;color:var(--gold)">🪙 ${total.toLocaleString()}</div></div>
      <div><div class="fz-sub">Paid back (sells)</div><div style="font-size:18px;font-weight:700;color:var(--danger)">− ${refund.toLocaleString()}</div></div>
      <div><div class="fz-sub">Feed drops paid out</div><div style="font-size:18px;font-weight:700;color:var(--danger)">− ${out.toLocaleString()}</div></div>
      <div><div class="fz-sub">Net burn</div><div style="font-size:18px;font-weight:700;color:var(--success)">🪙 ${(total - refund - out).toLocaleString()}</div></div></div>
    ${BURN.map(([k, l]) => `<div class="fz-bar"><span>${l}</span><div class="fz-meter"><i style="width:${(Number(B[k]) || 0) / max * 100}%"></i></div><b>${Number(B[k]) || 0}</b></div>`).join('')}</div>`;
  h += `<div class="panel"><div class="panel-title">🎨 Art queue · ${pods.length} incubating</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">Upload the file to the repo before the pod hatches. Hybrid: <code>fused_&lt;a&gt;_&lt;b&gt;.gif</code> (species A→Z). Same species: <code>twohead_&lt;species&gt;.gif</code> (15 total). No file yet? The pet shows the split placeholder and switches to the real art by itself.</div>
    ${pods.length || fused.length ? `<div style="overflow-x:auto"><table class="fz-art"><tr><th>Pet</th><th>Player</th><th>Hatches</th><th>Art file</th><th>Status</th></tr>
      ${pods.concat(fused).map(x => { const f = artFile(x.a, x.b), a = FA.art[f];
        return `<tr><td><span class="fz-row" style="gap:6px">${fuseImg(x.a, x.b, 'sm')}${esc(x.name)}</span></td><td>${esc(x.playerName || x.playerId)}</td>
          <td>${x.status === 'pod' ? `${x.shiftsLeft} shift${x.shiftsLeft === 1 ? '' : 's'} (${esc(fmtShift(x.hatchShift))})` : 'Hatched'}</td><td><code>${esc(f)}</code></td>
          <td>${a === true ? '<span class="fz-pill green">Art uploaded</span>' : a === 'checking' ? '…' : `<span class="fz-pill ${x.status === 'fused' || x.shiftsLeft <= 1 ? 'red' : 'gold'}">${x.status === 'fused' ? 'Placeholder showing' : x.shiftsLeft <= 1 ? 'Due soon' : 'Needs art'}</span>`}</td></tr>`; }).join('')}</table></div>`
      : '<div class="empty-state">No pods yet.</div>'}</div>`;
  h += `<div class="panel"><div class="panel-title">🧬 Fused pets · ${fused.length}</div>
    ${fused.length ? `<div style="overflow-x:auto"><table class="fz-art"><tr><th>Player</th><th>Pet</th><th>Tier</th><th>Abilities</th><th>Streak</th><th>Coach</th><th></th></tr>
      ${fused.map(x => `<tr><td>${esc(x.playerName || x.playerId)}</td><td>${esc(x.name)}</td><td style="color:var(--gold)">${'★'.repeat(x.tier || 1)}</td>
        <td style="font-size:12px">${(x.abil || []).map(k => ABIL[k] ? ABIL[k].n : k).join(' · ')}</td><td>🔥 ${x.streak || 0}</td><td>${x.coach ? '📣' : '—'}</td>
        <td><button class="btn btn-outline btn-sm" onclick="faRemove('${esc(x.playerId)}')">Remove</button></td></tr>`).join('')}</table></div>` : '<div class="empty-state">None yet.</div>'}</div>`;
  const pins = j.pins || {}, roster = (DB.players || []).filter(p => p.active !== false);
  h += `<div class="panel"><div class="panel-title">🔐 Fusion PINs</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">To set up (or reset) a player's Fusion PIN, get a one-time setup code and send it to them privately (Slack DM). They type it once while creating their PIN. Codes expire after 48 hours. Getting a new code signs out their old PIN.</div>
    ${FA.code ? `<div class="fz-msg" style="color:var(--gold)">🔑 Setup code for <b>${esc(FA.code.name)}</b>: <b style="font-size:18px;letter-spacing:.12em">${esc(FA.code.code)}</b> · send it privately · expires ${esc(new Date(FA.code.exp).toLocaleString('en-US', { timeZone:'Asia/Manila', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }))} PHT</div>` : ''}
    ${roster.length ? `<div class="fz-row" style="gap:6px;margin-top:8px">${roster.map(p => `<span class="fz-pill ${pins[p.id] ? 'green' : ''}">${esc(p.name)} ${pins[p.id] ? '🔐' : '· no PIN'} <a href="#" style="color:inherit" onclick="faSetupCode('${esc(p.id)}','${esc(p.name)}');return false">${pins[p.id] ? 'reset code' : 'get code'}</a></span>`).join('')}</div>` : '<div class="empty-state">No roster loaded.</div>'}</div>`;
  h += `<div class="panel"><div class="panel-title">⚙️ Prices & rules</div>
    ${NUMS.map(([g, fs]) => `<div class="pra-sec">${g}</div><div class="pra-form">${fs.map(num).join('')}</div>`).join('')}
    <div class="pra-sec">Ability pool (new fusions and re-rolls only roll abilities that are On)</div>
    <div class="pra-form">${Object.keys(ABIL).map(k => { const a = ABIL[k]; return `<div class="pra-f"><label>${a.ic} ${a.n}<small>${a.g}${a.pup ? '' : ' · needs a game hook (FUSION_HANDOFF §6)'}</small></label>
      <select data-fzab="${k}"><option value="true" ${ab[k] ? 'selected' : ''}>On</option><option value="false" ${!ab[k] ? 'selected' : ''}>Off</option></select></div>`; }).join('')}</div>
    <div style="font-size:12px;color:var(--muted);margin-top:8px">Catalysts are vouchers: add 🦴 Mystic Bone to the Bayani Park loot table and 🐉 Boss Scale to the Raid chest table. Give 🏅 Race Medals / 📜 Lab Permits from Bayani City → 🎟️ Vouchers → Give voucher (or automatically once Viktor adds the 2 one-liners).</div>
    <div class="pra-save"><span class="pra-msg" style="color:${FA.ok ? 'var(--success)' : 'var(--danger)'}">${esc(FA.msg)}</span><span><button class="btn btn-gold" ${off ? 'disabled' : ''} onclick="faSave()">💾 Save Fusion Lab settings</button></span></div></div>`;
  root.innerHTML = h;
}
window.faSave = async () => {
  const s = Object.assign({}, DEF, (FA.data && FA.data.settings) || {});
  document.querySelectorAll('#fzaRoot [data-fz]').forEach(el => { const k = el.dataset.fz, t = el.dataset.t;
    s[k] = t === 'bool' ? el.value === 'true' : t === 'text' ? el.value.trim() : Math.max(0, Math.round(Number(el.value) || 0)); });
  s.abil = {}; document.querySelectorAll('#fzaRoot [data-fzab]').forEach(el => { s.abil[el.dataset.fzab] = el.value === 'true'; });
  if(!Object.values(s.abil).filter(Boolean).length){ FA.ok = false; FA.msg = 'Turn on at least 2 abilities.'; return faRender(); }
  const j = await adminCall('save', { settings:s });
  FA.ok = !!(j && j.ok); FA.msg = FA.ok ? '✅ Saved.' : '⚠ ' + ((j && j.error) || 'Failed');
  if(FA.ok && j.settings) FA.data.settings = j.settings;
  faRender();
};
window.faSetupCode = async (pid, name) => {
  if(!confirm(`Make a one-time setup code for ${name}?${'\n\n'}If they already have a Fusion PIN, it stops working and they set a new one with this code.`)) return;
  const j = await adminCall('setup_code', { playerId:pid });
  if(j && j.ok && j.code){ FA.code = { name, code:j.code, exp:j.expiresAt }; FA.ok = true; FA.msg = ''; } else { FA.ok = false; FA.msg = '⚠ ' + ((j && j.error) || 'Failed'); }
  faLoad();
};
window.faRemove = async pid => {
  if(!confirm('Remove this fused pet? Nothing is refunded.')) return;
  const j = await adminCall('remove', { playerId:pid });
  FA.ok = !!(j && j.ok); FA.msg = FA.ok ? 'Removed.' : '⚠ ' + ((j && j.error) || 'Failed'); faLoad();
};

// ═════════════════════ BOOT ═════════════════════
injectPlayer(); injectAdmin();
setTimeout(() => { injectPlayer(); injectAdmin(); load(true); }, 1500);
if(typeof gpGo === 'function'){
  const _go = window.gpGo;
  window.gpGo = function(v){ const r = _go.apply(this, arguments); if(v === 'fusion'){ render(); load(true); } return r; };
}
setInterval(() => { if(document.hidden) return; injectPlayer(); if(viewOn()) load(); else if(Date.now() - F.at > 120000) load(true); }, 15000);
setInterval(() => { if(adminVisible() && !document.hidden) faLoad(); }, 30000);
try { if(sessionStorage.getItem('gpView') === 'fusion') setTimeout(() => gpGo('fusion'), 1800); } catch(e){}
})();
