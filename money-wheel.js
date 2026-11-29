// ═══════════════════════════════════════════════════════════════════════════
//  money-wheel.js — 💰 Sir Rendy's Money Wheel · SMB Game Portal
//  v1 · 2026-11-29 · load AFTER fusion-lab.js
//  Backend: new ops on the existing bingo-games action "fusion" (see MONEY_WHEEL_HANDOFF.md).
//  Until those ops answer, the tab shows a "Coming soon" preview and admin says "waiting for backend".
//
//  Player side (💰 Money Wheel tab, right after 🃏 Beat Sir Rendy):
//   • Once a month, inside the spin window (weekdays, no holidays).
//   • Costs: the player's hatched fused pet (sacrificed, gone for good) + the spin fee.
//     Requirements (★ tier, care streak, games used, fee) are the Fusion Lab "wheel" settings.
//   • Prizes: Bokya, ₱5–₱500, 🎁 Mystery chest (egg or game item), and the Golden Slice headline
//     prize (admin-set amount, tiny chance, locked until its requirements are met).
//   • Golden Slice jackpot grows: starts at `headline`, + growStep every 7 days from growStart, up to growCap.
//     It resets to `headline` (growStart = win date) after someone wins it. Paid outside the monthly cap.
//   • PHP wins are logged for payroll; admin marks them paid. Over the monthly cap → chest instead.
//  Sign-in reuses the Fusion PIN session (same token as the Fusion Lab). Server decides everything;
//  the wheel only animates to the result the server sends back.
// ═══════════════════════════════════════════════════════════════════════════
(function(){
'use strict';
if(typeof GP_TITLES === 'undefined' || typeof gpGo !== 'function' || typeof GAMES_URL === 'undefined') return;

const esc = s => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])));
const me = () => (typeof currentPlayer !== 'undefined' && currentPlayer) ? currentPlayer : null;
const bal = () => Number(typeof _myTokenBalance !== 'undefined' ? _myTokenBalance : 0) || 0;
const peso = n => '₱' + Number(n || 0).toLocaleString('en-US');

// ── catalog (keys must match MONEY_WHEEL_HANDOFF.md) ───────────────────────
// Wheel order, clockwise from the top. Equal-size slices; the chance is what matters.
const SLICES = [
  { k:'gold',  php:0,   color:'#F2B632', ink:'#1b1400' },
  { k:'bokya', php:0,   color:'#3A4270', label:'Bokya' },
  { k:'p5',    php:5,   color:'#1F7A55' },
  { k:'p10',   php:10,  color:'#5A4FD6' },
  { k:'p20',   php:20,  color:'#23905F' },
  { k:'chest', php:0,   color:'#C2477A', label:'🎁 Chest' },
  { k:'p50',   php:50,  color:'#6A5CFF' },
  { k:'p100',  php:100, color:'#26A870' },
  { k:'p200',  php:200, color:'#7D70FF' },
  { k:'p300',  php:300, color:'#1FBF80' },
  { k:'p400',  php:400, color:'#E0703A' },
  { k:'p500',  php:500, color:'#13D692' },
];
SLICES.forEach(s => { if(!s.label && s.php) s.label = peso(s.php); });
const CHEST = [
  ['egg',        '🥚', 'Pet egg (random species)'],
  ['care',       '🐾', 'Pet Care Pack (3 uses)'],
  ['bingo',      '🎟️', 'Free BINGO card'],
  ['blackout',   '🎟️', 'Blackout Card'],
  ['spin',       '🎡', 'Free Spin the Wheel spin'],
  ['cat_bone',   '🦴', 'Mystic Bone (Fusion catalyst)'],
  ['cat_scale',  '🐉', 'Boss Scale (Fusion catalyst)'],
  ['cat_medal',  '🏅', 'Race Medal (Fusion catalyst)'],
  ['cat_permit', '📜', 'Lab Permit (Fusion catalyst)'],
  ['tok25',      '🪙', '25 SMB Tokens'],
];
// Golden Slice unlock: the player joined every checked game this month (goldGames). Team burn goal and
// pet tier are optional extras (0 / ★1 = off).
const GOLD_GAMES = [['race', '🏁', 'Pet Race'], ['city', '🏙️', 'Bayani City'], ['park', '🌳', 'Bayani Park'], ['marathon', '🏃', 'World Marathon'], ['bingo', '🎱', 'BINGO']];
const DEF = { on:false, beta:'', headline:1000, goldPct:0.0000001, goldBurnGoal:0, goldTier:1,
  growOn:true, growStep:250, growCap:5000, growStart:'2026-12-01',
  goldGames:{ race:true, city:true, park:true, marathon:true, bingo:true },
  odds:{ p5:22, p10:16, p20:11, chest:9, p50:7, p100:3, p200:1, p300:0.5, p400:0.3, p500:0.2 },
  budget:1500, startDay:1, endDay:19, slackMin:100, slackSpin:true, slackGold:true,
  chest:{ egg:true, care:true, bingo:true, blackout:true, spin:true, cat_bone:true, cat_scale:true, cat_medal:true, cat_permit:true, tok25:false } };
const FZDEF = { wheelFee:100, wheelTier:3, wheelStreak:10, wheelGames:3 };

function merge(s){ s = s || {}; return Object.assign({}, DEF, s, { odds:Object.assign({}, DEF.odds, s.odds || {}), chest:Object.assign({}, DEF.chest, s.chest || {}), goldGames:Object.assign({}, DEF.goldGames, s.goldGames || {}) }); }
function sumOdds(s, goldLive){ return Object.values(s.odds).reduce((a, v) => a + (Number(v) || 0), 0) + (goldLive ? Number(s.goldPct) || 0 : 0); }
function chanceOf(k, s, goldLive){
  if(k === 'gold') return goldLive ? Number(s.goldPct) || 0 : 0;
  if(k === 'bokya') return Math.max(0, 100 - sumOdds(s, goldLive));
  return Number(s.odds[k]) || 0;
}
function fmtPct(p){
  if(!p) return '0%';
  if(p >= 1) return (+p.toFixed(1)) + '%';
  if(p >= 0.01) return (+p.toFixed(2)) + '%';
  return p.toFixed(12).replace(/0+$/, '') + '%';
}
// Growing jackpot. The server sends { now, nextAt, maxAt } as `jackpot`; this is the same formula as a fallback/preview.
const isoAdd = (iso, days) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const todayPH = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const fmtDay = iso => iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', { month:'short', day:'numeric', timeZone:'UTC' }) : '';
function jackpotCalc(s, today){
  const base = Number(s.headline) || 0, step = Number(s.growStep) || 0, cap = Math.max(base, Number(s.growCap) || base);
  if(!s.growOn || !step || !/^\d{4}-\d{2}-\d{2}$/.test(s.growStart || '')) return { now:base, nextAt:'', maxAt:'' };
  const days = Math.floor((Date.parse(today + 'T12:00:00Z') - Date.parse(s.growStart + 'T12:00:00Z')) / 864e5);
  const weeks = Math.max(0, Math.floor(days / 7)), now = Math.min(cap, base + step * weeks), steps = Math.ceil((cap - base) / step);
  return { now, nextAt: now < cap ? isoAdd(s.growStart, Math.max(weeks + 1, days < 0 ? 0 : weeks + 1) * 7) : '', maxAt: isoAdd(s.growStart, steps * 7), started: days >= 0 };
}
function jackpotOf(s, useServer){
  if(useServer && W.data && W.data.jackpot && Number(W.data.jackpot.now) > 0) return Object.assign(jackpotCalc(s, todayPH()), W.data.jackpot);
  return jackpotCalc(s, todayPH());
}
const sliceLabel = (sl, s) => sl.k === 'gold' ? peso(jackpotOf(s, true).now) : sl.label;
const monthName = ym => { if(!ym) return ''; const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-US', { month:'long', timeZone:'UTC' }); };

// ── API (same session token as the Fusion Lab) ─────────────────────────────
const tokGet = pid => { try { return sessionStorage.getItem('fzTok:' + pid) || ''; } catch(e){ return ''; } };
const tokClear = pid => { try { sessionStorage.removeItem('fzTok:' + pid); } catch(e){} };
async function api(body){
  const m = me(); if(!m || !m.id) return { ok:false, error:'Login first.' };
  const pid = m.id;
  try {
    const r = await fetch(GAMES_URL, { method:'POST', headers:{ 'Content-Type':'application/json' }, cache:'no-store',
      body: JSON.stringify(Object.assign({ action:'fusion', playerId:pid, playerName:m.name || '', token:tokGet(pid) }, body)),
      signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined });
    const j = await r.json().catch(() => null);
    if(!j || typeof j.ok !== 'boolean') return { ok:false, error: r.ok ? 'Could not confirm. Refresh before retrying.' : 'offline' };
    if(j.auth && body.op !== 'wheel_state') tokClear(pid);
    if(!me() || me().id !== pid) return { ok:false, error:'Player changed. Open the wheel again.' };
    return j;
  } catch(e){ return { ok:false, error:'Could not confirm. Refresh before retrying.' }; }
}

// ── state ──────────────────────────────────────────────────────────────────
// W.data = { ok, wheel:{settings}, fz:{wheelFee,…}, needLogin, month:'2026-12', window:{open, from, to, reason},
//            team:{burn, goal}, me:{ fusion, spunThisMonth, lastSpin, played:{race,city,park,marathon,bingo}, history:[] }, paidThisMonth, capLeft }
const W = { data:null, off:false, at:0, fetching:false, busy:false, confirm:false, msg:'', ok:true, pid:undefined, result:null, spinning:false };
const cfg = () => merge(W.data && W.data.wheel && W.data.wheel.settings);
const fzc = () => Object.assign({}, FZDEF, (W.data && W.data.fz) || {});
function isBeta(){ const m = me(), b = String(cfg().beta || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean); return !!(m && b.includes(String(m.name || '').toLowerCase())); }
function status(){ if(!W.data) return W.off ? 'soon' : 'loading'; if(!(cfg().on || isBeta())) return 'soon'; return 'live'; }
function samePlayer(){ const m = me(), id = m ? m.id : null; if(W.pid !== id){ W.pid = id; W.data = null; W.off = false; W.msg = ''; W.confirm = false; W.result = null; } }

async function load(force){
  samePlayer();
  if(!me() || W.fetching || W.spinning) return;
  if(!force && W.data && Date.now() - W.at < 20000) return render();
  W.fetching = true;
  const j = await api({ op:'wheel_state' });
  W.fetching = false; W.at = Date.now();
  if(j && (j.ok || j.auth) && j.wheel){ W.data = j; W.off = false; if(j.ok) absorb(j); }
  else if(!W.data){ W.off = true; }
  if(!W.spinning) render();
  badges();
}
function absorb(j){
  if(Array.isArray(j.pets)){ const m = me(); if(m){ DB.pets = DB.pets || {}; DB.pets[m.id] = j.pets; } }
  if(Array.isArray(j.vouchers)){ const m = me(); if(m){ DB.vouchers = DB.vouchers || {}; DB.vouchers[m.id] = j.vouchers; } }
  if(j.tokens !== undefined && j.tokens !== null){ try { _myTokenBalance = j.tokens; } catch(e){} }
}

// ── eligibility (display only; the server re-checks everything) ────────────
function checks(){
  const d = W.data || {}, m = d.me || {}, f = m.fusion, c = fzc(), w = d.window || {};
  const hatched = !!(f && f.status === 'fused');
  return [
    [hatched, hatched ? `Hatched fused pet: ${f.name}` : f ? 'Your fused pet is still incubating' : 'Own a hatched fused pet (Fusion Lab)', f ? `★${f.tier || 1}` : ''],
    [hatched && (f.tier || 1) >= c.wheelTier, `Fused pet is ★${c.wheelTier}`, hatched ? `★${f.tier || 1}` : ''],
    [hatched && (f.streak || 0) >= c.wheelStreak, `${c.wheelStreak}-shift care streak`, hatched ? `${f.streak || 0} / ${c.wheelStreak}` : ''],
    [hatched && (f.games || []).length >= c.wheelGames, `Abilities used in ${c.wheelGames} different games`, hatched ? `${(f.games || []).length} / ${c.wheelGames}` : ''],
    [bal() >= c.wheelFee, `Spin fee ${c.wheelFee} 🪙`, `you have ${bal()}`],
    [!m.spunThisMonth, `No spin yet in ${monthName(d.month) || 'this month'}`, m.spunThisMonth ? 'used' : ''],
    [!!w.open, w.open ? 'Spin window is open' : (w.reason || 'Spin window is closed'), w.from && w.to ? `${w.from}–${w.to}` : ''],
  ];
}
function goldReq(){
  const d = W.data || {}, s = cfg(), t = d.team || {}, f = d.me && d.me.fusion, burn = Number(t.burn) || 0, goal = Number(s.goldBurnGoal) || 0;
  const played = (d.me && d.me.played) || {};
  const rows = GOLD_GAMES.filter(([k]) => s.goldGames[k]).map(([k, ic, n]) => [!!played[k], `${ic} Joined ${n} this month`, played[k] ? 'yes' : 'not yet']);
  if(goal > 0) rows.push([burn >= goal, `Team burns ${goal.toLocaleString()} 🪙 this month`, `${burn.toLocaleString()}`]);
  if(s.goldTier > 1) rows.push([!!(f && f.status === 'fused' && (f.tier || 1) >= s.goldTier), `Your sacrificed pet is ★${s.goldTier}`, f ? `★${f.tier || 1}` : '—']);
  return { rows, live: rows.every(r => r[0]), burn, goal };
}

// ═════════════════════ STYLES ═════════════════════
const css = document.createElement('style');
css.textContent = `
.mw-wrap{display:grid;gap:16px;min-width:0}
.mw-head{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.mw-head h2{margin:0;font-size:19px;color:var(--white)}.mw-head p{margin:2px 0 0;color:var(--muted);font-size:13px}
.mw-tag{display:inline-block;font-size:10.5px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;padding:3px 9px;border-radius:99px;background:rgba(227,166,62,.16);color:var(--gold)}
.mw-pill{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:700;padding:3px 8px;border-radius:99px;background:rgba(255,255,255,.07);color:var(--muted)}
.mw-pill.gold{background:rgba(227,166,62,.15);color:var(--gold)}.mw-pill.green{background:rgba(91,216,138,.14);color:#7fe3a5}.mw-pill.red{background:rgba(229,72,77,.15);color:#ff8f8f}
.mw-sub{color:var(--muted);font-size:12.5px;line-height:1.5}
.mw-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:16px}
.mw-stage{display:flex;flex-direction:column;align-items:center;gap:14px;background:radial-gradient(circle at 50% 38%,rgba(227,166,62,.10),transparent 62%),var(--card-bg)}
.mw-wheel{position:relative;width:min(100%,430px);aspect-ratio:1}
.mw-wheel canvas{width:100%;height:100%;display:block}
.mw-ptr{position:absolute;left:50%;top:-6px;transform:translateX(-50%);border-left:16px solid transparent;border-right:16px solid transparent;border-top:30px solid #F2B632;filter:drop-shadow(0 3px 2px rgba(0,0,0,.5));z-index:2}
.mw-hub{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:22%;aspect-ratio:1;border-radius:50%;background:#0b1020;border:4px solid #F2B632;display:grid;place-items:center;text-align:center;font:800 11px/1.1 inherit;color:#F2B632}
.mw-spin{all:unset;box-sizing:border-box;cursor:pointer;text-align:center;background:#F2B632;color:#1b1400;font-weight:800;font-size:17px;padding:13px 30px;border-radius:999px;box-shadow:0 6px 0 #9c6f08}
.mw-spin:active{transform:translateY(3px);box-shadow:0 3px 0 #9c6f08}.mw-spin[disabled]{opacity:.45;cursor:not-allowed}
.mw-spin:focus-visible{outline:3px solid var(--white);outline-offset:3px}
.mw-confirm{width:100%;border-radius:12px;padding:12px 14px;display:grid;gap:10px;background:rgba(229,72,77,.08);box-shadow:inset 0 0 0 1px rgba(229,72,77,.6)}
.mw-confirm b{font-size:16px;color:var(--white)}
.mw-result{min-height:50px;text-align:center}.mw-result b{display:block;font-size:22px;color:var(--white)}.mw-result.win b{color:#7fe3a5}
.mw-lock{display:flex;gap:12px;align-items:flex-start;width:100%;border-radius:12px;padding:10px 12px;border:1px dashed rgba(227,166,62,.7);background:rgba(227,166,62,.05)}
.mw-lock .ic{font-size:22px}
.mw-meter{height:8px;border-radius:99px;background:var(--line);overflow:hidden;margin-top:6px}.mw-meter i{display:block;height:100%;background:linear-gradient(90deg,#A77BFF,#E3A63E)}
.mw-req{list-style:none;padding:0;margin:0;display:grid;gap:7px}
.mw-req li{display:flex;gap:10px;align-items:center;padding:7px 10px;border-radius:10px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line);font-size:13px;color:var(--white)}
.mw-req.tight li{padding:3px 0;background:none;box-shadow:none;font-size:12.5px}
.mw-req .st{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:800;flex:none;background:rgba(229,72,77,.85);color:#2a0000}
.mw-req .st.ok{background:#5BD88A;color:#002a12}
.mw-req .mt{margin-left:auto;font-size:12px;color:var(--muted);text-align:right}
.mw-pet{display:flex;gap:12px;align-items:center;padding:10px;border-radius:12px;background:var(--card-bg);box-shadow:inset 0 0 0 1px rgba(167,123,255,.5);margin-bottom:10px}
.mw-tbl{width:100%;border-collapse:collapse;font-size:13px}
.mw-tbl th,.mw-tbl td{text-align:left;padding:6px;border-bottom:1px solid var(--line)}
.mw-tbl th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);font-weight:700}
.mw-tbl td.n,.mw-tbl th.n{text-align:right;font-variant-numeric:tabular-nums}
.mw-tbl td input{width:110px;text-align:right}
.mw-sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:middle}
.mw-msg{margin-top:8px;font-size:13px;font-weight:600}
.mw-chips{display:flex;flex-wrap:wrap;gap:6px}
.mw-chip{display:inline-flex;align-items:center;gap:6px;border-radius:99px;padding:4px 10px;font-size:12.5px;background:var(--card-bg);box-shadow:inset 0 0 0 1px var(--line);color:var(--white);cursor:pointer}
.mw-chip input{width:auto;margin:0}
@media(max-width:1000px){.mw-grid{grid-template-columns:minmax(0,1fr)}}
@media(prefers-reduced-motion:reduce){.mw-spin{transition:none}}
`;
document.head.appendChild(css);

// ═════════════════════ WHEEL DRAWING ═════════════════════
const N = SLICES.length, ARC = 2 * Math.PI / N;
let rot = 0;
function draw(){
  const cv = document.getElementById('mwCanvas'); if(!cv) return;
  const ctx = cv.getContext('2d'), r = cv.width / 2, s = cfg(), goldLive = W.data ? goldReq().live : false;
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.save(); ctx.translate(r, r); ctx.rotate(rot);
  SLICES.forEach((sl, i) => {
    const a0 = i * ARC - Math.PI / 2 - ARC / 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r - 14, a0, a0 + ARC); ctx.closePath();
    ctx.fillStyle = sl.color; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#0b1020'; ctx.stroke();
    ctx.save(); ctx.rotate(a0 + ARC / 2); ctx.textAlign = 'right'; ctx.fillStyle = sl.ink || '#fff';
    ctx.font = (sl.k === 'gold' ? '800 34px ' : '700 31px ') + 'system-ui,-apple-system,Segoe UI,sans-serif';
    ctx.fillText(sliceLabel(sl, s), r - 44, 11);
    if(sl.k === 'gold'){ ctx.font = '700 17px system-ui,sans-serif'; ctx.fillText(goldLive ? '✨ LIVE' : '🔒 LOCKED', r - 50, 36); }
    ctx.restore();
  });
  ctx.restore();
  ctx.beginPath(); ctx.arc(r, r, r - 8, 0, 2 * Math.PI); ctx.lineWidth = 12; ctx.strokeStyle = '#F2B632'; ctx.stroke();
  for(let i = 0; i < N * 2; i++){ const a = i * Math.PI / N; ctx.beginPath(); ctx.arc(r + Math.cos(a) * (r - 8), r + Math.sin(a) * (r - 8), 6, 0, 2 * Math.PI); ctx.fillStyle = '#fff7d6'; ctx.fill(); }
}
// Spin: free-wheel while the server decides, then ease into the slice it sent back.
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch(e){ return false; } };
let freeRaf = 0;
function freeSpin(){ let last = performance.now(); const step = t => { rot += (t - last) * 0.012; last = t; draw(); freeRaf = requestAnimationFrame(step); }; freeRaf = requestAnimationFrame(step); }
function landOn(key){
  return new Promise(done => {
    cancelAnimationFrame(freeRaf);
    const idx = Math.max(0, SLICES.findIndex(s => s.k === key));
    const target = -idx * ARC, cur = ((rot % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const delta = ((target - cur) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    const start = rot, end = rot + delta + 2 * Math.PI * 4 + (Math.random() - .5) * ARC * .6, dur = reduced() ? 10 : 4200, t0 = performance.now();
    const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 4); rot = start + (end - start) * e; draw(); k < 1 ? requestAnimationFrame(step) : done(); };
    requestAnimationFrame(step);
  });
}

// ═════════════════════ PLAYER SIDE ═════════════════════
GP_TITLES.mwheel = "Sir Rendy's Money Wheel";
function injectPlayer(){
  const nav = document.getElementById('gpNav');
  if(nav && !nav.querySelector('[data-v="mwheel"]')){
    const b = document.createElement('button'); b.className = 'sub'; b.dataset.v = 'mwheel'; b.setAttribute('onclick', "gpGo('mwheel')");
    b.innerHTML = '💰 Money Wheel <span class="gp-cnt" id="gpCntMwheel"></span>';
    const after = nav.querySelector('[data-v="l9"]'); // right after Beat Sir Rendy
    after ? after.after(b) : nav.appendChild(b);
  }
  const games = document.querySelector('#gpv-player .gp-games');
  if(games && !document.getElementById('gpTileMwheel')){
    const d = document.createElement('div'); d.className = 'gp-game'; d.setAttribute('onclick', "gpGo('mwheel')");
    d.innerHTML = '<span class="ic">💰</span><b>Money Wheel</b><span class="gp-left" id="gpTileMwheel">Coming soon</span>';
    const race = Array.from(games.children).find(x => (x.getAttribute('onclick') || '').includes("'race'"));
    race ? race.after(d) : games.appendChild(d);
  }
  const anyView = document.querySelector('.gp-view');
  if(anyView && !document.getElementById('gpv-mwheel')){
    const s = document.createElement('section'); s.className = 'gp-view'; s.id = 'gpv-mwheel'; s.innerHTML = '<div id="mwRoot" class="mw-wrap"></div>';
    anyView.parentNode.appendChild(s);
  }
}
function badges(){
  const st = status(), m = W.data && W.data.me;
  const c = document.getElementById('gpCntMwheel'); if(c) c.textContent = st !== 'live' ? 'Soon' : m && m.spunThisMonth ? '✓' : (W.data.window && W.data.window.open ? 'Open' : '');
  const t = document.getElementById('gpTileMwheel');
  if(t) t.textContent = st !== 'live' ? 'Coming soon' : m && m.spunThisMonth ? 'Spun this month' : `Win up to ${peso(jackpotOf(cfg(), true).now)}`;
}
const viewOn = () => typeof _gpView !== 'undefined' && _gpView === 'mwheel';

function render(){
  samePlayer();
  const root = document.getElementById('mwRoot'); if(!root) return;
  const st = status();
  if(st === 'loading'){ root.innerHTML = '<div class="gp-card"><div class="empty-state">Loading Money Wheel…</div></div>'; return; }
  if(st === 'soon'){ root.innerHTML = soonHtml(); draw(); return; }
  root.innerHTML = headHtml() + bodyHtml();
  draw();
}
function headHtml(){
  const s = cfg(), c = fzc();
  return `<div class="gp-card"><div class="mw-head"><div><span class="mw-tag">💰 Monthly</span><h2>Sir Rendy's Money Wheel</h2>
    <p>Sacrifice your fused pet for one spin. Real pesos go to your next payroll.</p></div>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><span class="mw-pill gold">Up to ${peso(jackpotOf(s, true).now)}</span><span class="mw-pill red">Fused pet is used up</span><span class="mw-pill">🪙 ${c.wheelFee} fee</span></div></div>
    ${W.msg ? `<div class="mw-msg" style="color:${W.ok ? 'var(--success,#5BD88A)' : 'var(--danger,#ff8f8f)'}">${esc(W.msg)}</div>` : ''}</div>`;
}
function bodyHtml(){
  const d = W.data, s = cfg(), f = d.me && d.me.fusion, g = goldReq(), ck = checks(), allOk = ck.every(r => r[0]);
  const needLogin = !!d.needLogin || !!d.auth;
  let action;
  if(W.spinning) action = `<button class="mw-spin" disabled>Umiikot…</button>`;
  else if(needLogin) action = `<button class="mw-spin" onclick="gpGo('fusion')">🔐 Sign in at the Fusion Lab first</button>`;
  else if(d.me && d.me.spunThisMonth) action = `<button class="mw-spin" disabled>Next spin: ${esc(monthName(d.nextMonth) || 'next month')}</button>`;
  else if(W.confirm) action = `<div class="mw-confirm"><b>Isakripisyo si ${esc(f ? f.name : 'your pet')}?</b>
      <div class="mw-sub">${esc(f ? f.name : 'Your fused pet')} (★${f ? f.tier || 1 : 1}) is removed for good and its 2 pet slots open up. You also pay the ${fzc().wheelFee} 🪙 fee. This can't be undone.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-danger btn-sm" style="background:var(--danger,#e5484d);color:#fff" onclick="mwSpin()">Yes, sacrifice &amp; spin</button><button class="btn btn-outline btn-sm" onclick="mwConfirm(false)">Keep my pet</button></div></div>`;
  else action = `<button class="mw-spin" ${allOk && !W.busy ? '' : 'disabled'} onclick="mwConfirm(true)">🔥 ${f && f.status === 'fused' ? `Sacrifice ${esc(f.name)} &amp; Spin` : 'Sacrifice &amp; Spin'}</button>`;
  const res = W.result ? resultHtml(W.result) : `<span class="mw-sub">${esc(windowTxt(d))}</span>`;
  const jp = jackpotOf(s, true);
  const lock = `<div class="mw-lock"><div class="ic">${g.live ? '✨' : '🔒'}</div><div style="flex:1;min-width:0">
      <b style="color:var(--white)">${peso(jp.now)} Golden Slice</b> <span class="mw-pill ${g.live ? 'green' : 'gold'}">${g.live ? 'LIVE for you' : 'LOCKED'}</span>
      ${s.growOn && jp.nextAt ? `<div class="mw-sub" style="color:var(--gold)">📈 Grows +${peso(s.growStep)} every week · next on ${esc(fmtDay(jp.nextAt))} · up to ${peso(s.growCap)}</div>` : s.growOn && jp.now >= s.growCap ? `<div class="mw-sub" style="color:var(--gold)">🔥 At its max of ${peso(s.growCap)}</div>` : ''}
      <div class="mw-sub">The rarest slice on the wheel. It only becomes winnable once every box below is ticked.</div>
      <ul class="mw-req tight" style="margin-top:4px">${g.rows.map(([ok, t, mt]) => `<li><span class="st ${ok ? 'ok' : ''}">${ok ? '✓' : '!'}</span>${esc(t)}<span class="mt">${esc(mt)}</span></li>`).join('')}</ul>
      <div class="mw-meter"><i style="width:${g.rows.length ? g.rows.filter(r => r[0]).length / g.rows.length * 100 : 100}%"></i></div></div></div>`;
  const petCard = f ? `<div class="mw-pet">${typeof window.FUSION_IMG === 'function' ? window.FUSION_IMG(f.a, f.b, 'md glow') : '<span style="font-size:34px">🧬</span>'}
      <div><b style="color:var(--white)">${esc(f.name)}</b> <span class="mw-sub">· ${f.status === 'pod' ? 'incubating' : 'fused'}</span><div class="mw-sub" style="color:var(--gold)">${'★'.repeat(f.tier || 1)}<span style="color:var(--line)">${'★'.repeat(Math.max(0, 3 - (f.tier || 1)))}</span> · 🔥 ${f.streak || 0} streak</div></div></div>`
    : `<div class="empty-state" style="margin-bottom:10px">No fused pet yet. Make one in the <a href="#" onclick="gpGo('fusion');return false">🧪 Fusion Lab</a>.</div>`;
  // Players see the prize list only, no percentages (admin decision). Bigger prizes are rarer.
  const prizes = SLICES.slice().sort((a, b) => (b.k === 'gold') - (a.k === 'gold') || b.php - a.php || (a.k === 'bokya') - (b.k === 'bokya'))
    .map(sl => `<span class="mw-chip" style="cursor:default"><span class="mw-sw" style="background:${sl.color};margin:0"></span>${esc(sliceLabel(sl, s))}${sl.k === 'gold' ? (g.live ? ' ✨' : ' 🔒') : ''}</span>`).join('');
  const hist = (d.me && d.me.history) || [];
  return `<div class="mw-grid">
    <div class="gp-card mw-stage">
      <div class="mw-wheel"><div class="mw-ptr" aria-hidden="true"></div><canvas id="mwCanvas" width="860" height="860" aria-label="Money wheel"></canvas><div class="mw-hub">SIR<br>RENDY</div></div>
      ${action}
      <div class="mw-result ${W.result && W.result.php > 0 ? 'win' : ''}" aria-live="polite">${res}</div>
      ${lock}
    </div>
    <div class="mw-wrap">
      <div class="gp-card"><b style="color:var(--white)">Your offering</b><div style="margin-top:10px">${petCard}</div>
        <ul class="mw-req">${ck.map(([ok, t, mt]) => `<li><span class="st ${ok ? 'ok' : ''}">${ok ? '✓' : '!'}</span>${esc(t)}<span class="mt">${esc(mt)}</span></li>`).join('')}</ul></div>
      <div class="gp-card"><b style="color:var(--white)">Prizes</b>
        <div class="mw-chips" style="margin-top:8px">${prizes}</div>
        <div class="mw-sub" style="margin-top:8px">The bigger the prize, the rarer it is. 🎁 Chest = one random pet egg or game item. PHP wins go to the next payroll.</div></div>
      ${hist.length ? `<div class="gp-card"><b style="color:var(--white)">My past spins</b><div style="overflow-x:auto;margin-top:8px"><table class="mw-tbl"><tr><th>Month</th><th>Pet</th><th>Prize</th></tr>
        ${hist.map(x => `<tr><td>${esc(monthName(x.month))}</td><td>${esc(x.petName || '')}</td><td>${esc(x.label || '')}${x.php ? (x.paid ? ' <span class="mw-pill green">paid</span>' : ' <span class="mw-pill gold">for payroll</span>') : ''}</td></tr>`).join('')}</table></div></div>` : ''}
    </div></div>`;
}
function windowTxt(d){ const w = d.window || {}; return w.open ? `${monthName(d.month)} spin window open until ${w.to || 'the cut-off'} (weekdays only)` : (w.reason || 'Spin window is closed'); }
function resultHtml(r){
  if(r.php > 0) return `<b>Panalo! ${esc(peso(r.php))}</b><span class="mw-sub">${r.capped ? '' : 'Logged for your next payroll.'}${r.slack ? ' Posted to Slack.' : ''}</span>`;
  if(r.key === 'bokya') return `<b>Bokya ngayong buwan</b><span class="mw-sub">${esc(r.petName || 'Your pet')}'s sacrifice is remembered. Balik next month, Bayani.</span>`;
  return `<b>🎁 ${esc(r.chest ? r.chest.label : 'Mystery chest')}</b><span class="mw-sub">${r.capped ? `This month's cash budget is used up, so your ${esc(peso(r.cappedPhp))} became a chest. ` : ''}Added to your account.</span>`;
}
function soonHtml(){
  const s = cfg();
  return `<div class="gp-card"><div class="mw-head"><div><span class="mw-tag">● Coming soon</span><h2>💰 Sir Rendy's Money Wheel</h2>
    <p>Once a month, sacrifice your fused pet for one spin at real pesos: Bokya to ${peso(500)}, plus the locked ${peso(jackpotOf(s, true).now)} Golden Slice that grows every week.</p></div></div>
    <div class="mw-wheel" style="margin:16px auto 0;max-width:340px"><div class="mw-ptr" aria-hidden="true"></div><canvas id="mwCanvas" width="860" height="860" aria-label="Money wheel preview"></canvas><div class="mw-hub">SIR<br>RENDY</div></div>
    <div class="mw-sub" style="text-align:center;margin-top:10px">Start now: raise a fused pet in the 🧪 Fusion Lab to ★3.</div></div>`;
}

// ── player actions ─────────────────────────────────────────────────────────
window.mwConfirm = on => { W.confirm = !!on; W.msg = ''; render(); };
window.mwSpin = async () => {
  if(W.busy || W.spinning) return;
  W.busy = true; W.spinning = true; W.confirm = false; W.msg = ''; W.result = null; render();
  freeSpin();
  const j = await api({ op:'wheel_spin', ref:'mw_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) });
  if(!(j && j.ok && j.result)){
    cancelAnimationFrame(freeRaf); W.spinning = false; W.busy = false; W.ok = false;
    W.msg = (j && j.error) || 'Spin not confirmed. Your pet and tokens are safe unless the page says otherwise. Refresh to check.';
    W.at = 0; render(); setTimeout(() => load(true), 400); return;
  }
  absorb(j);
  await landOn(j.result.key);
  W.result = j.result; W.spinning = false; W.busy = false; W.ok = true; W.msg = '';
  if(j.state) W.data = Object.assign({}, W.data, j.state);
  W.at = Date.now();
  try { if(typeof refreshTokenBalance === 'function') refreshTokenBalance(); } catch(e){}
  try { if(typeof renderBingoPetsPanel === 'function') renderBingoPetsPanel(); } catch(e){}
  try { if(typeof window.renderVouchers === 'function') window.renderVouchers(); } catch(e){}
  try { if(window.FUSION && typeof window.FUSION.reload === 'function') window.FUSION.reload(); } catch(e){}
  render(); badges();
};

// ═════════════════════ ADMIN SIDE ═════════════════════
const MA = { data:null, err:'', msg:'', ok:true, s:null, hookMsg:'' };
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
  const anchor = document.querySelector('.tab-btn[data-tab="lucky9"]');
  if(anchor && !document.querySelector('.tab-btn[data-tab="mwheel"]')){
    const b = document.createElement('button'); b.className = 'tab-btn'; b.dataset.tab = 'mwheel'; b.setAttribute('onclick', "switchAdminTab('mwheel')");
    b.innerHTML = '💰 Money Wheel <span class="adm-chip">NEW</span>'; anchor.after(b);
  }
  const at = document.getElementById('tab-lucky9');
  if(at && !document.getElementById('tab-mwheel')){
    const d = document.createElement('div'); d.className = 'tab-content'; d.id = 'tab-mwheel'; d.innerHTML = '<div id="mwaRoot"><div class="panel"><div class="empty-state">Loading…</div></div></div>'; at.after(d);
  }
}
if(typeof switchAdminTab === 'function'){
  const _sw = window.switchAdminTab;
  window.switchAdminTab = function(name){ const r = _sw.apply(this, arguments); if(name === 'mwheel') maLoad(); return r; };
}
const adminVisible = () => { const t = document.getElementById('tab-mwheel'); return !!(t && t.classList.contains('active')); };
async function maLoad(){
  const j = await adminCall('wheel_get');
  if(j && j.ok && j.wheel){ MA.data = j; MA.err = ''; }
  else { MA.err = (j && j.error) || 'offline'; if(!MA.data) MA.data = { ok:true, wheel:{ settings:{} }, fz:{}, log:[], team:{}, offline:true }; }
  if(!MA.s || MA.ok) MA.s = merge(MA.data.wheel.settings);
  maRender();
}
function maRender(){
  const root = document.getElementById('mwaRoot'); if(!root || !MA.data) return;
  const j = MA.data, s = MA.s || merge(j.wheel.settings), fz = Object.assign({}, FZDEF, j.fz || {}), off = j.offline || MA.err === 'offline';
  const others = Object.values(s.odds).reduce((a, v) => a + (Number(v) || 0), 0), over = others + (Number(s.goldPct) || 0) > 100;
  const ev = SLICES.reduce((a, sl) => a + chanceOf(sl.k, s, false) / 100 * (sl.php || 0), 0);
  const log = j.log || [], month = j.month || '', mlog = log.filter(x => x.month === month);
  const paid = mlog.filter(x => x.php > 0 && x.paid).reduce((a, x) => a + x.php, 0), owed = mlog.filter(x => x.php > 0 && !x.paid).reduce((a, x) => a + x.php, 0);
  const t = j.team || {}, burn = Number(t.burn) || 0;
  const num = (k, l, h, step, min) => `<div class="pra-f"><label>${l}<small>${h}</small></label><input type="number" min="${min ?? 0}" step="${step || 1}" value="${esc(s[k])}" onchange="mwaSet('${k}',this.value)"></div>`;
  let h = off ? `<div class="panel" style="border-color:rgba(226,104,95,.5)"><div class="panel-title" style="color:var(--danger)">⚠ Backend not live yet</div>
    <div style="font-size:13px">The Money Wheel ops on bingo-games aren't deployed yet, so players see "Coming soon" and saving won't work. It goes live once Viktor follows MONEY_WHEEL_HANDOFF.md.</div></div>` : '';
  h += `<div class="panel"><div class="panel-title">💰 Sir Rendy's Money Wheel</div>
    <div class="pra-form"><div class="pra-f"><label>Open<small>Off = "Coming soon"</small></label><select onchange="mwaSet('on',this.value==='true')"><option value="true" ${s.on ? 'selected' : ''}>On</option><option value="false" ${!s.on ? 'selected' : ''}>Off</option></select></div>
      <div class="pra-f" style="grid-column:span 2"><label>Beta testers<small>comma-separated player names</small></label><input type="text" maxlength="500" value="${esc(s.beta || '')}" oninput="mwaSet('beta',this.value,1)"></div></div></div>`;
  h += `<div class="panel"><div class="panel-title">🎯 Prizes &amp; chances</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">Type a chance for each prize. Bokya automatically takes whatever is left to reach 100%. Only admins see these numbers; players see the prize list.</div>
    <div style="overflow-x:auto"><table class="mw-tbl"><tr><th>Slice</th><th class="n">Chance %</th><th class="n">Avg cost / spin</th></tr>
    ${SLICES.filter(sl => sl.k !== 'gold').map(sl => { const p = chanceOf(sl.k, s, false);
      return `<tr><td><span class="mw-sw" style="background:${sl.color}"></span>${esc(sl.label)}</td>
        <td class="n">${sl.k === 'bokya' ? `${fmtPct(p)} <span class="mw-pill">auto</span>` : `<input type="number" min="0" step="0.1" value="${esc(s.odds[sl.k])}" onchange="mwaOdds('${sl.k}',this.value)">`}</td>
        <td class="n">${sl.php ? '₱' + (p / 100 * sl.php).toFixed(2) : '—'}</td></tr>`; }).join('')}</table></div>
    <div style="font-size:12.5px;margin-top:8px">Expected cash per spin: <b>₱${ev.toFixed(2)}</b> (Golden Slice not counted). 10 spins ≈ <b>₱${Math.round(ev * 10).toLocaleString()}</b> a month.</div>
    ${over ? '<div style="color:var(--danger);font-size:12.5px;font-weight:600;margin-top:6px">Chances add up to more than 100%. Lower one of them.</div>' : ''}</div>`;
  h += `<div class="panel"><div class="panel-title">✨ Golden Slice</div>
    <div class="pra-form">${num('headline', 'Starting prize', '₱ · also what it resets to after a win', 250)}${num('goldPct', 'Chance once unlocked', '% (0.0000001 = 1 in a billion)', 0.0000001)}
      <div class="pra-f"><label>Weekly growth<small>On = grows every 7 days</small></label><select onchange="mwaSet('growOn',this.value==='true')"><option value="true" ${s.growOn ? 'selected' : ''}>On</option><option value="false" ${!s.growOn ? 'selected' : ''}>Off</option></select></div>
      ${num('growStep', 'Grows by', '₱ per week', 50)}${num('growCap', 'Maximum', '₱ cap', 500)}
      <div class="pra-f"><label>Growth counted from<small>date · resets on a win</small></label><input type="date" value="${esc(s.growStart || '')}" onchange="mwaSet('growStart',this.value,1);maRender()"></div>
      ${num('goldBurnGoal', 'Team burn goal (optional)', '🪙 burned by everyone this month · 0 = off', 1000)}${num('goldTier', 'Sacrificed pet tier (optional)', '★ needed · 1 = off', 1, 1)}</div>
    <div class="pra-sec">Unlock: the player joined these games this month</div>
    <div class="mw-chips">${GOLD_GAMES.map(([k, ic, n]) => `<label class="mw-chip"><input type="checkbox" ${s.goldGames[k] ? 'checked' : ''} onchange="mwaGoldGame('${k}',this.checked)">${ic} ${n}</label>`).join('')}</div>
    ${Number(s.goldBurnGoal) > 0 ? `<div style="font-size:12.5px;margin-top:8px">Team burn this month: <b>🪙 ${burn.toLocaleString()}</b> / ${Number(s.goldBurnGoal).toLocaleString()}${burn >= s.goldBurnGoal ? ' <span class="mw-pill green">team goal reached</span>' : ''}</div>` : ''}
    ${(() => { const jp = (j.jackpot && Number(j.jackpot.now) > 0 && MA.ok) ? Object.assign(jackpotCalc(s, todayPH()), j.jackpot) : jackpotCalc(s, todayPH());
      return `<div style="font-size:12.5px;margin-top:10px">Jackpot now: <b style="color:var(--gold)">${peso(jp.now)}</b>${s.growOn ? (jp.nextAt ? ` · next +${peso(s.growStep)} on <b>${esc(fmtDay(jp.nextAt))}</b> · reaches ${peso(s.growCap)} on <b>${esc(fmtDay(jp.maxAt))}</b>` : ' · at its max') : ' · growth off'}</div>`; })()}
    <div style="font-size:12px;color:var(--muted);margin-top:4px">The Golden Slice is paid outside the monthly cash cap. After someone wins it, it goes back to the starting prize and starts growing again.</div></div>`;
  h += `<div class="panel"><div class="panel-title">📅 Monthly rules</div>
    <div class="pra-form">${num('budget', 'Monthly cash cap', '₱ · ₱5–₱500 slices only; over it they pay a chest', 100)}${num('startDay', 'Window opens', 'day of month', 1, 1)}${num('endDay', 'Window closes', 'day of month', 1, 1)}</div>
    <div style="font-size:12px;color:var(--muted);margin-top:8px">Weekends and holidays inside the window are skipped automatically. One spin per player per month.</div>
    <div class="pra-sec">Spin requirements (shared with the Fusion Lab)</div>
    <div style="font-size:12.5px">Fee <b>${fz.wheelFee} 🪙</b> · fused pet <b>★${fz.wheelTier}</b> · <b>${fz.wheelStreak}</b>-shift care streak · abilities used in <b>${fz.wheelGames}</b> games
      <button class="btn btn-outline btn-sm" style="margin-left:8px" onclick="switchAdminTab('fusion')">Edit in 🧪 Fusion Lab</button></div></div>`;
  h += `<div class="panel"><div class="panel-title">🎁 Mystery chest pool</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">One checked item is picked at random. Eggs need a free pet slot; the sacrifice frees 2.</div>
    <div class="mw-chips">${CHEST.map(([k, ic, l]) => `<label class="mw-chip"><input type="checkbox" ${s.chest[k] ? 'checked' : ''} onchange="mwaChest('${k}',this.checked)">${ic} ${esc(l)}</label>`).join('')}</div></div>`;
  h += `<div class="panel"><div class="panel-title">🔔 Slack</div>
    <div class="pra-form">${num('slackMin', 'Post cash wins from', '₱', 50)}
      <div class="pra-f"><label>Post each sacrifice<small>"Nag-alay si …"</small></label><select onchange="mwaSet('slackSpin',this.value==='true')"><option value="true" ${s.slackSpin ? 'selected' : ''}>Yes</option><option value="false" ${!s.slackSpin ? 'selected' : ''}>No</option></select></div>
      <div class="pra-f"><label>Post Golden Slice unlock<small>when the team goal is hit</small></label><select onchange="mwaSet('slackGold',this.value==='true')"><option value="true" ${s.slackGold ? 'selected' : ''}>Yes</option><option value="false" ${!s.slackGold ? 'selected' : ''}>No</option></select></div></div>
    <div class="pra-sec">Webhook</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${j.hook && j.hook.own ? '✅ Money Wheel webhook set (hidden)' : j.hook && j.hook.fallback ? 'Not set — posting to the Mini Games channel for now' : 'Not set — no Slack posts'}. Stored on the server, never shown again.</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><input id="mwaHook" type="url" placeholder="https://hooks.slack.com/services/…" style="flex:1;min-width:220px">
      <button class="btn btn-gold btn-sm" ${off ? 'disabled' : ''} onclick="mwaHook()">Save</button><button class="btn btn-outline btn-sm" ${off ? 'disabled' : ''} onclick="mwaHookTest()">Test</button></div>
    ${MA.hookMsg ? `<div class="mw-msg">${esc(MA.hookMsg)}</div>` : ''}</div>`;
  h += `<div class="panel"><div class="panel-title">🧾 Spins · ${esc(monthName(month) || 'this month')}</div>
    <div style="font-size:12.5px;margin-bottom:8px">Paid: <b>${peso(paid)}</b> · Waiting for payroll: <b style="color:var(--gold)">${peso(owed)}</b> · Cap ${peso(s.budget)} · Pets sacrificed: <b>${mlog.length}</b></div>
    ${log.length ? `<div style="overflow-x:auto"><table class="mw-tbl"><tr><th>When (PHT)</th><th>Player</th><th>Pet sacrificed</th><th>Prize</th><th>Payroll</th></tr>
      ${log.map(x => `<tr><td>${esc(new Date(x.at).toLocaleString('en-PH', { timeZone:'Asia/Manila', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }))}</td>
        <td>${esc(x.playerName || (typeof playerNameById === 'function' ? playerNameById(x.playerId) : x.playerId))}</td><td>${esc(x.petName || '')} ${x.petTier ? `<span style="color:var(--gold)">${'★'.repeat(x.petTier)}</span>` : ''}</td>
        <td>${esc(x.label || x.key)}${x.capped ? ' <span class="mw-pill">over cap</span>' : ''}</td>
        <td>${x.php > 0 ? (x.paid ? `<span class="mw-pill green">Paid</span> <a href="#" style="font-size:11px;color:var(--muted)" onclick="mwaPaid('${esc(x.id)}',false);return false">undo</a>` : `<button class="btn btn-gold btn-sm" onclick="mwaPaid('${esc(x.id)}',true)">Mark paid</button>`) : '—'}</td></tr>`).join('')}</table></div>` : '<div class="empty-state">No spins yet.</div>'}</div>`;
  h += `<div class="pra-save"><span class="pra-msg" style="color:${MA.ok ? 'var(--success)' : 'var(--danger)'}">${esc(MA.msg)}</span><span><button class="btn btn-gold" ${off || over ? 'disabled' : ''} onclick="mwaSave()">💾 Save Money Wheel settings</button></span></div>`;
  root.innerHTML = h;
}
window.mwaSet = (k, v, isText) => { MA.s[k] = typeof v === 'boolean' ? v : isText ? String(v) : Math.max(0, Number(v) || 0); MA.ok = false; MA.msg = 'Unsaved changes'; if(!isText) maRender(); };
window.mwaOdds = (k, v) => { MA.s.odds[k] = Math.max(0, Number(v) || 0); MA.ok = false; MA.msg = 'Unsaved changes'; maRender(); };
window.mwaGoldGame = (k, on) => { MA.s.goldGames[k] = !!on; MA.ok = false; MA.msg = 'Unsaved changes'; };
window.mwaChest = (k, on) => { MA.s.chest[k] = !!on; MA.ok = false; MA.msg = 'Unsaved changes'; };
window.mwaSave = async () => {
  const s = MA.s;
  if(!Object.values(s.chest).some(Boolean)) { MA.ok = false; MA.msg = 'Check at least one chest item.'; return maRender(); }
  if(!(s.startDay >= 1 && s.endDay >= s.startDay && s.endDay <= 31)) { MA.ok = false; MA.msg = 'Window days must be 1–31 and close on or after it opens.'; return maRender(); }
  const j = await adminCall('wheel_save', { settings:s });
  MA.ok = !!(j && j.ok); MA.msg = MA.ok ? '✅ Saved.' : '⚠ ' + ((j && j.error) || 'Failed');
  if(MA.ok && j.settings){ MA.data.wheel.settings = j.settings; MA.s = merge(j.settings); }
  maRender();
};
window.mwaPaid = async (id, paid) => {
  const j = await adminCall('wheel_paid', { id, paid });
  if(!(j && j.ok)){ MA.ok = false; MA.msg = '⚠ ' + ((j && j.error) || 'Failed'); return maRender(); }
  const x = (MA.data.log || []).find(r => r.id === id); if(x) x.paid = paid; maRender();
};
window.mwaHook = async () => {
  const url = ((document.getElementById('mwaHook') || {}).value || '').trim();
  if(url && !/^https:\/\/hooks\.slack\.com\//.test(url)){ MA.hookMsg = 'That doesn\'t look like a Slack webhook URL.'; return maRender(); }
  if(!url && !confirm('Clear the Money Wheel webhook? Posts go back to the Mini Games channel.')) return;
  const j = await adminCall('wheel_hook', { url });
  MA.hookMsg = j && j.ok ? (url ? '✅ Webhook saved.' : 'Webhook cleared.') : '⚠ ' + ((j && j.error) || 'Failed'); maLoad();
};
window.mwaHookTest = async () => { const j = await adminCall('wheel_hook_test', {}); MA.hookMsg = j && j.ok ? '✅ Test message sent.' : '⚠ ' + ((j && j.error) || 'Failed'); maRender(); };

// ═════════════════════ BOOT ═════════════════════
if(typeof TOKEN_EVENT_LABELS !== 'undefined') Object.assign(TOKEN_EVENT_LABELS, { fusion_wheel:"💰 Money Wheel spin fee", wheel_chest:'🎁 Money Wheel chest' });
injectPlayer(); injectAdmin();
setTimeout(() => { injectPlayer(); injectAdmin(); load(true); }, 1700);
if(typeof gpGo === 'function'){
  const _go = window.gpGo;
  window.gpGo = function(v){ const r = _go.apply(this, arguments); if(v === 'mwheel'){ render(); load(true); } return r; };
}
setInterval(() => { if(document.hidden) return; injectPlayer(); if(viewOn()) load(); else if(Date.now() - W.at > 180000) load(true); }, 15000);
setInterval(() => { if(adminVisible() && !document.hidden && !(document.getElementById('mwaRoot') || document.body).contains(document.activeElement)) maLoad(); }, 30000);
try { if(sessionStorage.getItem('gpView') === 'mwheel') setTimeout(() => gpGo('mwheel'), 1900); } catch(e){}
})();
