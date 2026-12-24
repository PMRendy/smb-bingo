// ═══════════════════════════════════════════════════════════════════════════
//  bingo-auto.js — 🎱 BINGO Auto Start + Auto Validate Winner · SMB Game Portal
//  v1.1 · 2026-11-29 · load after holidays.js, before bingo-extras.js. No new backend: uses the same shared
//  /state game (saveDB / loadDB) and Slack relay the BINGO page already uses.
//  v1.1: the 🏢 Client Pod Night day (bingo-extras.js) gets its own start time + lobby.
//  v1.2: 🏆 Blackout Friday — the only PHP-prize game (always Blackout, own time/lobby/pacing,
//        every Friday or every 2 weeks). All other auto games pay SMB Tokens only.
//  v1.3: full BINGO ON/OFF switch (Admin → ⚙️ GAME SETTINGS). OFF = players see "closed", and no auto
//        or manual game can start. Saved as DB.autoBingo.closed; schedules stay as they were.
//
//  ⏰ AUTO START (Admin → BINGO → ⚙️ Settings)
//   • The lobby opens N min before the start time (RSVP, card buying, Ask/Give),
//     the first ball drops at the start time, then a ball every X min (or paced to
//     finish by a target time). Shift days + holiday skip follow holidays.js.
//   • No admin tab needed: every open portal tab runs a tiny scheduler. One tab is
//     the "host" (the tab that started the game or drew last). If the host tab
//     closes, another open tab takes over after ~1 min. Before acting, a tab reloads
//     the game and re-checks, so only one draw lands per slot.
//
//  ✅ AUTO VALIDATE WINNER
//   • A BINGO claim counts only if the player MARKED the pattern AND every marked
//     number was really drawn (same rule as before).
//   • The first valid claim opens a 5- or 10-min claim window. Draws pause. Every
//     valid claim inside the window splits the prize. When the window ends, the
//     system re-checks every claim and announces the winner(s) (Slack + portal),
//     credits the token pot split, and logs the game.
//   • A false BINGO is rejected privately (only that player sees it). Optional
//     penalty: BINGO button locked for the next 5 draws.
//   • Admin can still Approve now / Reject a claim from the Game Control tab.
// ═══════════════════════════════════════════════════════════════════════════
(function(){
'use strict';
if(typeof DB === 'undefined' || typeof saveDB !== 'function' || typeof loadDB !== 'function') return;

const esc = s => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIN = 60000;
const TAB = 'tab_' + Math.random().toString(36).slice(2, 10);
const TAKEOVER_MS = 45000 + Math.floor(Math.random() * 40000); // non-host tabs wait this long past due
const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

const DEFAULTS = {
  on:false, startTime:'23:00', days:[1,2,3,4,5], lobbyMin:15,
  pace:'fixed', every:4, endTime:'05:00',
  pattern:'random', prize:'PHP 300', tokenPrize:0,
  skipHolidays:true, slack:true, skipKey:null,
  v:{ on:false, windowMin:5, penalty:'lock5' },
  // 🏆 Blackout Friday: the only game with a PHP prize. Mon–Thu games pay SMB Tokens only.
  fri:{ on:true, weeks:1, anchor:'', startTime:'00:00', lobbyMin:120, prize:'PHP 300', pace:'end', every:4, endTime:'06:00' },
};
function cfg(){
  const c = Object.assign({}, DEFAULTS, DB.autoBingo || {});
  c.v = Object.assign({}, DEFAULTS.v, (DB.autoBingo && DB.autoBingo.v) || {});
  if(!Array.isArray(c.days)) c.days = DEFAULTS.days.slice();
  c.fri = Object.assign({}, DEFAULTS.fri, (DB.autoBingo && DB.autoBingo.fri) || {});
  return c;
}
const isClosed = () => !!(DB.autoBingo && DB.autoBingo.closed);
const isAdminTab = () => typeof _adminPinSession !== 'undefined' && !!_adminPinSession;

// ── Time helpers (PHT is UTC+8, no DST) ─────────────────────────────────────
function phtParts(t){ const d = new Date(t + 8 * 3600e3); return { y:d.getUTCFullYear(), m:d.getUTCMonth(), d:d.getUTCDate() }; }
function phtAt(y, m, d, hhmm){ const [H, M] = String(hhmm || '00:00').split(':').map(Number); return Date.UTC(y, m, d, H - 8, M); }
function etISO(t){ return new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date(t)); }
function etDow(t){ return new Date(etISO(t) + 'T12:00:00Z').getUTCDay(); }
function fmtT(t){ return new Date(t).toLocaleTimeString('en-US', { timeZone:'Asia/Manila', hour:'numeric', minute:'2-digit' }); }
function fmtDT(t){ return new Date(t).toLocaleString('en-US', { timeZone:'Asia/Manila', weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }); }
function mmss(ms){ ms = Math.max(0, ms); const s = Math.ceil(ms / 1000); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
const keyFor = ts => 'auto-' + new Date(ts).toISOString().slice(0, 16);
function holidayAt(ts){ return typeof window.gpHolidayToday === 'function' ? window.gpHolidayToday(ts) : null; }

// 🏢 Client Pod Night (bingo-extras.js): one shift day with its own start time + lobby.
// Returns { on, dow, startTime, lobbyMin } or null. Works even when Auto Start is off.
function podSched(){
  try { const p = typeof window.bxPodSchedule === 'function' ? window.bxPodSchedule() : null; return p && p.on ? p : null; } catch(e){ return null; }
}
function isPodTs(ts){ const p = podSched(); return !!(p && etDow(ts) === p.dow); }
// 🏆 Blackout Friday: Fridays (US date of the shift); "every 2 weeks" counts from the anchor Friday
function isFriTs(c, ts){
  const f = c.fri; if(!f || !f.on || etDow(ts) !== 5) return false;
  if(Number(f.weeks) !== 2 || !/^\d{4}-\d{2}-\d{2}$/.test(f.anchor || '')) return true;
  const wk = Math.round((Date.parse(etISO(ts) + 'T12:00:00Z') - Date.parse(f.anchor + 'T12:00:00Z')) / (7 * 864e5));
  return wk % 2 === 0;
}
// Special day (Pod Night / Blackout Friday) for a start time, or null for a regular Mon–Thu game
function specialFor(c, ts){
  if(isPodTs(ts)){ const p = podSched(); return { kind:'pod', startTime:p.startTime, lobbyMin:p.lobbyMin }; }
  if(isFriTs(c, ts)) return { kind:'fri', startTime:c.fri.startTime, lobbyMin:c.fri.lobbyMin };
  return null;
}
function lobbyFor(c, ts){ const s = specialFor(c, ts); return s ? s.lobbyMin : c.lobbyMin; }

// Next scheduled start (or the one in progress, up to 30 min after start time)
function nextStart(c, now){
  now = now || Date.now();
  const p = phtParts(now), pod = podSched();
  const times = [...new Set([c.on ? c.startTime : null, pod ? pod.startTime : null, c.fri.on ? c.fri.startTime : null].filter(Boolean))];
  let best = null;
  for(let k = -1; k <= 10; k++){
    for(const t of times){
      const ts = phtAt(p.y, p.m, p.d + k, t);
      if(ts + 30 * MIN < now) continue;
      const dow = etDow(ts);                                     // shift day = US date of that shift
      const sp = specialFor(c, ts);
      if(sp ? t !== sp.startTime : (!c.on || t !== c.startTime || !c.days.includes(dow))) continue;
      if(c.skipHolidays && holidayAt(ts)) continue;
      if(c.skipKey && c.skipKey === keyFor(ts)) continue;
      if(best === null || ts < best) best = ts;
    }
    if(best !== null) return best;
  }
  return null;
}
function intervalFor(c, startTs, friday){
  if(friday) c = c.fri;                                          // Blackout Friday has its own pacing
  if(c.pace === 'end'){
    let end = phtAt(...Object.values(phtParts(startTs)), c.endTime);
    if(end <= startTs) end += 24 * 60 * MIN;
    return Math.max(MIN, Math.round((end - startTs) / 74));
  }
  return Math.max(1, Number(c.every) || 4) * MIN;
}
// Shift end after a start time (5 PM US Eastern, see shiftEndHourPHT)
function shiftEndAfter(ts){
  const h = typeof shiftEndHourPHT === 'function' ? shiftEndHourPHT(new Date(ts)) : 5;
  const p = phtParts(ts); let e = Date.UTC(p.y, p.m, p.d, h - 8, 0);
  while(e <= ts) e += 24 * 60 * MIN;
  return e;
}
function pickPattern(c){
  if(c.pattern !== 'random' && PATTERNS[Number(c.pattern)]) return PATTERNS[Number(c.pattern)];
  return PATTERNS[Math.floor(Math.random() * PATTERNS.length)];
}

// ════════════════════════════════════════════════════════════
//  SCHEDULER (runs in every open tab)
// ════════════════════════════════════════════════════════════
let busy = false;
const live = g => !!(g && g.active && !g.ended);
function waitFor(host){ return host === TAB ? 0 : isAdminTab() ? 10000 : TAKEOVER_MS; }

async function tick(){
  if(busy || typeof _dbLoaded === 'undefined' || !_dbLoaded) return;
  const c = cfg(), g = DB.game, now = Date.now();
  try {
    // 1) Claim window over → announce
    if(live(g) && g.claimWin && now >= g.claimWin.end + waitFor(g.claimWin.host)) return await finalize(false);
    // 2) Auto start (lobby opens before the start time)
    if(!isClosed() && (c.on || podSched() || c.fri.on)){
      const ts = nextStart(c, now);
      if(ts && now >= ts - lobbyFor(c, ts) * MIN && now < ts + 30 * MIN){
        const key = keyFor(ts);
        if(!(g && g.autoKey === key) && !live(g) && DB.autoBingoRan !== key) return await startAuto(ts, key, c);
      }
    }
    // 3) Auto draw
    if(live(g) && g.auto && !g.claimWin && !g.pendingBingoClaim && !g.auto.stopped){
      const n = (g.drawnNumbers || []).length;
      const due = n ? (g.lastDrawAt || 0) + g.auto.intervalMs : g.auto.startAt;
      if(now >= due + waitFor(g.auto.host)) return await autoDraw(n);
    }
  } catch(e){ console.warn('[bingo-auto]', e); busy = false; }
}

async function startAuto(ts, key, c){
  busy = true;
  try {
    await loadDB();
    if(isClosed()) return;
    if((DB.game && DB.game.autoKey === key) || live(DB.game) || DB.autoBingoRan === key) return;
    if(!(DB.players || []).some(p => p.active !== false)) return;
    try { _endingGame = false; _lastLoggedClaimAt = null; } catch(e){}
    const id = generateId();
    const sched = !String(key).startsWith('now-');
    const fri = sched && isFriTs(c, ts) && !isPodTs(ts);
    const pattern = fri ? (PATTERNS.find(x => x.name === 'Blackout') || pickPattern(c)) : pickPattern(c);
    const startAt = Math.max(ts, Date.now());
    const tok = Math.max(0, parseInt(c.tokenPrize, 10) || 0);
    DB.autoBingoRan = key;
    DB.game = {
      id, active:true, ended:false, lobbyOpen:true, rsvpPlayerIds:[], skipPlayerIds:[],
      drawnNumbers:[], calledSet:[], pattern,
      // Blackout Friday = PHP prize · every other game = SMB Tokens only
      prize: fri ? (c.fri.prize || 'PHP 300') : (tok ? `${tok} SMB Tokens` : 'SMB Tokens'), tokenPrize: fri ? 0 : tok,
      playerCards:{}, playerMarks:{}, startedAt:Date.now(), lastDrawAt:null, claimedBy:null,
      autoKey:key, auto:{ startAt, intervalMs:intervalFor(c, startAt, fri), host:TAB, pace:fri ? c.fri.pace : c.pace, stopAt:shiftEndAfter(startAt) },
      claims:[], claimWin:null,
    };
    if(sched && isPodTs(ts)) DB.game.pod = true;   // 🏢 Client Pod Night
    if(fri) DB.game.friday = true;                 // 🏆 Blackout Friday
    await saveDBFull();
    await sleep(2000);
    await loadDB();
    if(!DB.game || DB.game.autoKey !== key || DB.game.id !== id) return; // another tab started it first
    if(c.slack){
      const every = Math.round(DB.game.auto.intervalMs / MIN * 10) / 10;
      let msg = buildStartMessage().replace(/⏰ Bawat .*? minuto, may bagong numero!/, `⏰ Auto-draw: bawat ${every} minuto, may bagong numero!`);
      if(DB.game.friday) msg = `🏆🏆 *BLACKOUT FRIDAY!* 🏆🏆\nPHP prize ngayong gabi: *${DB.game.prize}* — kailangang ma-BLACKOUT ang buong card! 💸\n\n` + msg;
      msg += `\n\n🤖 *Auto Start:* unang bola at *${fmtT(startAt)} PHT*. Lobby open na — RSVP na!`;
      if(DB.game.pod && typeof window.bxPodSlack === 'function'){ try { msg += '\n\n' + window.bxPodSlack(DB.game); } catch(e){} }
      postToSlack(msg);
    }
  } finally { busy = false; }
}

async function autoDraw(n){
  busy = true;
  try {
    await loadDB();
    const g = DB.game;
    if(!live(g) || !g.auto || g.claimWin || g.pendingBingoClaim || (g.drawnNumbers || []).length !== n) return;
    if(Date.now() > g.auto.stopAt){
      g.auto.stopped = true; await saveDB();
      postToSlack(`⏰ *Shift end na!* Auto-draw stopped at ${n} balls. Admin can continue or end tonight's game. 🌙`);
      return;
    }
    g.auto.host = TAB;
    await adminDrawNumber(true);
    // Self-check: if two tabs drew at the same moment, keep one ball list everywhere
    await sleep(2500);
    await loadDB();
    const h = DB.game;
    if(h && h.drawnNumbers && h.calledSet){
      const want = h.drawnNumbers.map(x => x.full);
      if(want.join() !== h.calledSet.join()){ h.calledSet = want; await saveDB(); }
    }
  } finally { busy = false; }
}

// Lock the existing admin auto-draw timer out of auto games (the scheduler owns them)
if(typeof window.startAutoDrawTimer === 'function'){
  const _start = window.startAutoDrawTimer;
  window.startAutoDrawTimer = function(){ if(DB.game && DB.game.auto) return; return _start.apply(this, arguments); };
}

// ════════════════════════════════════════════════════════════
//  AUTO VALIDATE — player claim + claim window + announce
// ════════════════════════════════════════════════════════════
const lockKey = g => `bingoAutoLock:${g.id}:${currentPlayer && currentPlayer.id}`;
function lockedUntil(g){ try { return parseInt(localStorage.getItem(lockKey(g)) || '0', 10) || 0; } catch(e){ return 0; } }
function setLock(g, untilDraw){ try { localStorage.setItem(lockKey(g), String(untilDraw)); } catch(e){} }

function rejectPrivately(g, c, why){
  showFalseBingoTease();
  const el = document.getElementById('falseBingoTease');
  let extra = '';
  if(c.v.penalty === 'lock5'){
    setLock(g, (g.drawnNumbers || []).length + 5);
    extra = ' 🔒 BINGO button locked for the next 5 draws.';
  }
  if(el){ el.textContent = `✗ Hindi pa BINGO, Bayani! ${why}${extra}`; el.style.display = 'block'; setTimeout(() => { el.style.display = 'none'; }, 8000); }
}

// All claimants: the claims list plus the claim stamp kept in playerMarks
// (playerMarks is union-merged by the server, so a claim can't get lost)
function claimants(g){
  const out = new Map(), rej = g.claimRejected || {};
  (g.claims || []).forEach(cl => { if(cl && cl.pid && !(rej[cl.pid] >= cl.at)) out.set(cl.pid, cl); });
  const win = g.claimWin;
  Object.entries(g.playerMarks || {}).forEach(([pid, m]) => {
    const st = m && m.claim; if(!st || out.has(pid)) return;
    const at = Number(st.at) || 0;
    if(win && at >= win.start - MIN && !(rej[pid] >= at)){
      const p = (DB.players || []).find(x => x.id === pid);
      out.set(pid, { pid, name:(p && p.name) || 'Bayani', card:Number(st.card) || 1, at });
    }
  });
  return [...out.values()].sort((a, b) => a.at - b.at);
}
function claimValid(g, cl){
  const card = ((g.playerCards || {})[cl.pid] || [])[cl.card - 1];
  return !!(card && card.grid && checkWin(card.grid, g.pattern, new Set(g.calledSet || [])));
}

if(typeof window.playerClaimBingo === 'function'){
  const _claim = window.playerClaimBingo;
  window.playerClaimBingo = async function(){
    const c = cfg();
    if(!c.v.on) return _claim.apply(this, arguments);
    if(!currentPlayer) return;
    if(_localGameSnapshot && DB.game && _localGameSnapshot.id === DB.game.id) DB.game = mergeGameLocal(DB.game, _localGameSnapshot);
    await loadDB();
    let g = DB.game;
    if(!live(g)) return;
    const lu = lockedUntil(g), drawn = (g.drawnNumbers || []).length;
    if(lu > drawn){ playerLog(`🔒 BINGO button locked pa for ${lu - drawn} more draw(s) — false BINGO kanina.`, 'err'); return; }
    if(claimants(g).some(cl => cl.pid === currentPlayer.id)){ playerLog('✅ Naka-claim ka na — hintayin ang announcement.', 'ok'); return; }

    const calledSet = new Set(g.calledSet), cards = (g.playerCards && g.playerCards[currentPlayer.id]) || [];
    const myMarks = (g.playerMarks && g.playerMarks[currentPlayer.id]) || {};
    let ci = -1, real = false;
    cards.forEach((card, i) => {
      if(ci === -1 && checkWinManual(card.grid, g.pattern, myMarks[i] || {})){ ci = i; real = checkWin(card.grid, g.pattern, calledSet); }
    });
    if(ci === -1) return rejectPrivately(g, c, 'Hindi pa kumpleto ang pattern sa marks mo.');
    if(!real){
      const card = cards[ci], bad = card.grid.findIndex((n, i) => g.pattern.cells[i] && n !== 'FREE' && !calledSet.has(`${LETTERS[i % 5]}${n}`));
      return rejectPrivately(g, c, bad >= 0 ? `${LETTERS[bad % 5]}-${card.grid[bad]} hasn't been drawn yet.` : 'May marked number na hindi pa natatawag.');
    }

    const me = { pid:currentPlayer.id, name:currentPlayer.name, card:ci + 1, at:Date.now(), ball:drawn };
    let opened = false;
    for(let i = 0; i < 4; i++){
      g = DB.game; if(!live(g)) return;
      if(!Array.isArray(g.claims)) g.claims = [];
      if(!g.claims.some(cl => cl.pid === me.pid)) g.claims.push(me);
      if(!g.playerMarks) g.playerMarks = {};
      if(!g.playerMarks[me.pid]) g.playerMarks[me.pid] = {};
      g.playerMarks[me.pid].claim = { at:String(me.at), card:String(me.card) };
      if(!g.claimWin){ g.claimWin = { start:me.at, end:me.at + c.v.windowMin * MIN, host:TAB, minutes:c.v.windowMin }; opened = true; }
      if(!g.pendingBingoClaim) g.pendingBingoClaim = { playerName:me.name, cardIndex:me.card, claimedAt:me.at };
      await saveDB();
      await sleep(1200);
      await loadDB();
      if(DB.game && (DB.game.claims || []).some(cl => cl.pid === me.pid)) break;
    }
    g = DB.game;
    const end = g && g.claimWin ? g.claimWin.end : me.at + c.v.windowMin * MIN;
    playerLog(`✅ Valid BINGO! Announcement at ${fmtT(end)} PHT.`, 'ok');
    const btn = document.getElementById('playerBingoBtn'); if(btn){ btn.disabled = true; btn.textContent = '✅ Claimed! Checking…'; }
    if(opened && g && g.claimWin && g.claimWin.host === TAB){
      postToSlack(`🚨 *BINGO CLAIMED!* 🚨\n\n*${me.name}* ay nag-BINGO sa Card ${me.card}! ✅ _System-verified._\n\n` +
        `🎯 Pattern: *${g.pattern.name}* · 🎱 Draw #${drawn}\n⏳ *${c.v.windowMin}-minute claim window* — naka-pause ang draws. ` +
        `Kung kumpleto rin ang card mo sa mga bolang 'to, i-claim mo na — *hati sa premyo* ang lahat ng valid!\n🏆 Winner announcement at *${fmtT(end)} PHT*.`);
    } else {
      postToSlack(`➕ *Another valid BINGO:* *${me.name}* (Card ${me.card}) ✅ — split na ang premyo! Announcement at ${fmtT(end)} PHT. 👀`);
    }
  };
}

async function finalize(force){
  busy = true;
  try {
    await loadDB();
    let g = DB.game;
    if(!live(g) || !g.claimWin) return;
    if(!force && Date.now() < g.claimWin.end) return;
    // Claim the announce job, then make sure no other tab took it
    g.claimWin.finalBy = { tab:TAB, at:Date.now() };
    await saveDB(); await sleep(2500); await loadDB();
    g = DB.game;
    if(!live(g) || !g.claimWin || !g.claimWin.finalBy || g.claimWin.finalBy.tab !== TAB) return;

    const list = claimants(g), valid = list.filter(cl => claimValid(g, cl));
    if(!valid.length){
      g.claimWin = null; g.pendingBingoClaim = null; await saveDB();
      postToSlack(`🔎 Claim window closed — walang valid na BINGO. Tuloy ang laro! 🎱`);
      if(isAdminTab() && !g.auto && typeof startAutoDrawTimer === 'function') startAutoDrawTimer();
      return;
    }
    const names = [...new Set(valid.map(cl => cl.name))];
    g.autoValidated = { at:Date.now(), winners:valid.map(cl => ({ name:cl.name, card:cl.card, pid:cl.pid })) };
    g.claimWin = null;
    await adminEndGame(names);
    if(names.length > 1){
      postToSlack(`💰 *Split prize!* ${names.length} valid BINGO sa iisang claim window → *${(DB.game && DB.game.prize) || 'prize'}* hati-hati kina ${names.join(', ')}. ✅ _Auto-validated._`);
    }
  } finally { busy = false; }
}

// Admin actions on a claim
window.bauApprove = async () => { if(!isAdminTab() || busy) return; await finalize(true); };
window.bauReject = async pid => {
  if(!isAdminTab() || busy) return;
  busy = true;
  try {
    await loadDB(); const g = DB.game; if(!live(g)) return;
    g.claimRejected = Object.assign({}, g.claimRejected, { [pid]:Date.now() });
    g.claims = (g.claims || []).filter(cl => cl.pid !== pid);
    if(!claimants(g).length){ g.claimWin = null; g.pendingBingoClaim = null; }
    await saveDB();
    if(typeof adminLog === 'function') adminLog('Claim rejected by admin.', 'info');
    if(!g.claimWin && !g.auto && typeof startAutoDrawTimer === 'function') startAutoDrawTimer();
  } finally { busy = false; }
};

// ════════════════════════════════════════════════════════════
//  UI
// ════════════════════════════════════════════════════════════
const css = document.createElement('style');
css.textContent = `
.bau-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-top:1px dashed var(--line,rgba(255,255,255,.08))}
.bau-row:first-of-type{border-top:0}
.bau-row label{margin:0;font-weight:600;font-size:13px;color:var(--white);text-transform:none;letter-spacing:0}
.bau-row small{display:block;color:var(--muted);font-weight:400;font-size:11.5px}
.bau-row input,.bau-row select{margin:0;width:auto;min-width:0}
.bau-row input[type=number]{width:72px}
.bau-sw{position:relative;width:44px;height:24px;flex:none;display:inline-block}
.bau-sw input{opacity:0;width:0;height:0;position:absolute}
.bau-sw span{position:absolute;inset:0;background:#3a4062;border-radius:99px;transition:.2s;cursor:pointer}
.bau-sw span:before{content:"";position:absolute;width:18px;height:18px;left:3px;top:3px;background:#fff;border-radius:50%;transition:.2s}
.bau-sw input:checked+span{background:var(--success)}
.bau-sw input:checked+span:before{transform:translateX(20px)}
.bau-days{display:flex;gap:4px;flex-wrap:wrap}
.bau-days button,.bau-seg button{background:var(--card-bg);color:var(--muted);border:1px solid var(--line,rgba(255,255,255,.1));border-radius:8px;padding:4px 9px;cursor:pointer;font-size:12px}
.bau-days button.on{background:var(--teal);color:#06201d;border-color:var(--teal);font-weight:700}
.bau-seg{display:flex;gap:0}
.bau-seg button{border-radius:0}.bau-seg button:first-child{border-radius:8px 0 0 8px}.bau-seg button:last-child{border-radius:0 8px 8px 0}
.bau-seg button.on{background:var(--gold);color:#1a1400;border-color:var(--gold);font-weight:700}
.bau-status{border-radius:10px;padding:10px 12px;margin:12px 0 6px;font-size:13px;background:rgba(63,191,174,.1);border:1px solid rgba(63,191,174,.35)}
.bau-status.off{background:var(--card-bg);border-color:var(--line,rgba(255,255,255,.08));color:var(--muted)}
.bau-tl{margin:8px 0 0 4px;border-left:2px solid var(--line,rgba(255,255,255,.12));padding-left:12px}
.bau-tl div{position:relative;padding:2px 0;font-size:12.5px}
.bau-tl div:before{content:"";position:absolute;left:-18px;top:8px;width:10px;height:10px;border-radius:50%;background:var(--teal)}
.bau-tl b{display:inline-block;min-width:76px;color:var(--gold)}
.bau-claim{display:grid;grid-template-columns:1fr auto;gap:12px;align-items:center;background:var(--card-bg);border-radius:12px;padding:12px;margin-top:10px}
.bau-mini{display:grid;grid-template-columns:repeat(5,22px);gap:3px;margin-top:6px}
.bau-mini span{height:22px;border-radius:4px;background:rgba(255,255,255,.06);font-size:10px;display:grid;place-items:center;color:var(--muted)}
.bau-mini span.h{background:var(--success);color:#06281b;font-weight:700}
.bau-mini span.x{background:var(--danger);color:#2b0606;font-weight:700}
.bau-pill{font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;margin-left:6px}
.bau-pill.ok{background:rgba(78,203,132,.18);color:var(--success)}.bau-pill.bad{background:rgba(224,92,92,.18);color:var(--danger)}
.bau-timer{font-variant-numeric:tabular-nums;font-size:22px;font-weight:800;color:var(--gold);text-align:right}
.bau-timer small{display:block;font-size:11px;color:var(--muted);font-weight:500}
.bau-banner{border-radius:14px;padding:14px 16px;text-align:center;margin:12px 0;background:linear-gradient(135deg,rgba(124,92,255,.22),rgba(63,191,174,.12));border:1px solid rgba(124,92,255,.55)}
.bau-banner .big{font-size:26px;font-weight:800;color:var(--gold);font-variant-numeric:tabular-nums;margin:2px 0}
.bau-banner small{color:var(--muted);font-size:12px;display:block}
#gpv-bingo.bau-shut>:not(#bauShut){display:none!important}`;
document.head.appendChild(css);

// ── Admin settings panel (BINGO → ⚙️ Settings) ─────────────────────────────
let draft = null, saveMsg = '', saveOk = true, saving = false;
function injectSettings(){
  const tab = document.getElementById('tab-settings');
  if(!tab || document.getElementById('bauSettings')) return;
  const box = document.createElement('div'); box.id = 'bauSettings';
  const sub = tab.querySelector('.sub-row'); if(sub) sub.after(box); else tab.prepend(box);
}
const sw = (id, on) => `<label class="bau-sw"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} onchange="bauSet()"><span></span></label>`;
function renderSettings(){
  const el = document.getElementById('bauSettings'); if(!el) return;
  if(!draft) draft = JSON.parse(JSON.stringify(cfg()));
  const c = draft, now = Date.now(), ts = nextStart(c, now);
  const pats = `<option value="random" ${c.pattern === 'random' ? 'selected' : ''}>🎲 Random each game</option>` +
    PATTERNS.map((p, i) => `<option value="${i}" ${String(c.pattern) === String(i) ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  let status = '', tl = '';
  if(ts){
    const sp = specialFor(c, ts), friTs = !!(sp && sp.kind === 'fri');
    const iv = intervalFor(c, ts, friTs), lastBall = ts + iv * 74, stop = shiftEndAfter(ts);
    const kind = friTs ? `🏆 <b>Blackout Friday</b> · ${esc(c.fri.prize)}` : sp ? '🏢 <b>Client Pod Night</b> · tokens' : `🎱 Regular game · ${Number(c.tokenPrize) || 0} SMB Tokens`;
    status = `📅 <b>Next:</b> ${fmtDT(ts)} PHT · ${kind} · ~${Math.round(iv / MIN * 10) / 10} min per ball`;
    tl = `<div class="bau-tl"><div><b>${fmtT(ts - lobbyFor(c, ts) * MIN)}</b> Lobby opens · RSVP, cards, Ask/Give</div><div><b>${fmtT(ts)}</b> 🎱 First ball (auto)</div>
      <div><b>${fmtT(ts + iv * 30)}</b> ~Ball 30 · early winners possible</div>
      <div><b>${fmtT(Math.min(lastBall, stop))}</b> ${lastBall > stop ? `Shift ends · auto-draw stops (ball ~${Math.floor((stop - ts) / iv) + 1})` : 'Ball 75 · latest possible finish'}</div></div>`;
  }
  el.innerHTML = `
  <div class="panel">
    <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center">⏰ Auto Start ${sw('bauOn', c.on)}</div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 8px">Schedule the game: the lobby opens, the first ball drops, and draws run by themselves — no admin tab needed.</div>
    <div style="${c.on ? '' : 'opacity:.45'}">
      <div class="bau-row"><label>Start time (PHT)<small>First ball is drawn at this time</small></label><input type="time" id="bauStart" value="${esc(c.startTime)}" onchange="bauSet()"></div>
      <div class="bau-row"><label>Shift days<small>US date of the shift · weekends are off</small></label>
        <div class="bau-days">${DAYS.map((d, i) => `<button type="button" class="${c.days.includes(i) ? 'on' : ''}" onclick="bauDay(${i})">${d}</button>`).join('')}</div></div>
      <div class="bau-row"><label>Open lobby before start<small>RSVP, card buying + Ask/Give window</small></label><span><input type="number" id="bauLobby" min="0" max="120" value="${c.lobbyMin}" onchange="bauSet()"> min</span></div>
      <div class="bau-row"><label>Draw pacing</label><div class="bau-seg"><button type="button" class="${c.pace === 'fixed' ? 'on' : ''}" onclick="bauPace('fixed')">Fixed interval</button><button type="button" class="${c.pace === 'end' ? 'on' : ''}" onclick="bauPace('end')">Finish by…</button></div></div>
      ${c.pace === 'fixed'
        ? `<div class="bau-row"><label>Draw every<small>Auto-draw interval</small></label><span><input type="number" id="bauEvery" min="1" max="60" value="${c.every}" onchange="bauSet()"> min</span></div>`
        : `<div class="bau-row"><label>Target finish (PHT)<small>Spreads the 75 balls to land by this time</small></label><input type="time" id="bauEnd" value="${esc(c.endTime)}" onchange="bauSet()"></div>`}
      <div class="bau-row"><label>Winning pattern<small>Used by auto-started games</small></label><select id="bauPat" onchange="bauSet()">${pats}</select></div>
      <div class="bau-row"><label>Mon–Thu prize<small>SMB Tokens only · split evenly among winners · PHP is for Blackout Friday</small></label><span><input type="number" id="bauTok" min="0" value="${Number(c.tokenPrize) || 0}" onchange="bauSet()"> 🪙</span></div>
      <div class="bau-row"><label>Skip holidays<small>Uses the 🎌 Holidays list</small></label>${sw('bauHol', c.skipHolidays)}</div>
      <div class="bau-row"><label>Post to Slack on start<small>Start message + lobby reminder</small></label>${sw('bauSlack', c.slack)}</div>
    </div>
    ${ts ? `<div class="bau-status">${status}</div>${tl}` : c.on ? `<div class="bau-status off">No upcoming shift day in the next 10 days — check Shift days.</div>`
           : `<div class="bau-status off">Auto start is off — host starts and draws manually.</div>`}
  </div>

  <div class="panel">
    <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center">🏆 Blackout Friday ${sw('bauFOn', c.fri.on)}</div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 8px">The only game with a PHP prize. Always Blackout. Runs on Friday shifts (US date) even if Friday isn't ticked above. Mon–Thu games pay SMB Tokens only.</div>
    <div style="${c.fri.on ? '' : 'opacity:.45'}">
      <div class="bau-row"><label>How often</label><div class="bau-seg"><button type="button" class="${Number(c.fri.weeks) !== 2 ? 'on' : ''}" onclick="bauFriWeeks(1)">Every Friday</button><button type="button" class="${Number(c.fri.weeks) === 2 ? 'on' : ''}" onclick="bauFriWeeks(2)">Every 2 weeks</button></div></div>
      ${Number(c.fri.weeks) === 2 ? `<div class="bau-row"><label>A Blackout Friday<small>Pick any Friday that has the game · counts every 2 weeks from it</small></label><input type="date" id="bauFAnchor" value="${esc(c.fri.anchor)}" onchange="bauSet()"></div>` : ''}
      <div class="bau-row"><label>PHP prize<small>Shown to players and on Slack</small></label><input type="text" id="bauFPrize" value="${esc(c.fri.prize)}" style="width:140px" onchange="bauSet()"></div>
      <div class="bau-row"><label>First ball (PHT)<small>12:00 AM = midnight after the shift starts</small></label><input type="time" id="bauFStart" value="${esc(c.fri.startTime)}" onchange="bauSet()"></div>
      <div class="bau-row"><label>Open lobby before start</label><span><input type="number" id="bauFLobby" min="0" max="240" value="${c.fri.lobbyMin}" onchange="bauSet()"> min</span></div>
      <div class="bau-row"><label>Target finish (PHT)<small>Paces the balls so the Blackout lands near shift end</small></label><input type="time" id="bauFEnd" value="${esc(c.fri.endTime)}" onchange="bauSet()"></div>
    </div>
    ${c.skipKey && (!ts || c.skipKey !== keyFor(ts)) ? `<div style="font-size:12px;color:var(--muted);margin-top:6px">⏭️ Skipping ${esc(c.skipKey.replace('auto-', '').replace('T', ' '))} UTC · <a href="#" onclick="bauUnskip();return false">undo</a></div>` : ''}
  </div>

  <div class="panel">
    <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center">✅ Auto Validate Winner ${sw('bauVOn', c.v.on)}</div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 8px">When someone taps “I GOT BINGO”, the system checks the card against the drawn balls + tonight's pattern, then announces by itself.</div>
    <div style="${c.v.on ? '' : 'opacity:.45'}">
      <div class="bau-row"><label>Claim window<small>Other valid claims in this window split the prize</small></label>
        <div class="bau-seg"><button type="button" class="${c.v.windowMin === 5 ? 'on' : ''}" onclick="bauWin(5)">5 min</button><button type="button" class="${c.v.windowMin === 10 ? 'on' : ''}" onclick="bauWin(10)">10 min</button></div></div>
      <div class="bau-row"><label>What counts<small>Matches the “ikaw ang bahala sa pagmarka” rule</small></label><span class="bau-pill ok">Marked AND drawn only</span></div>
      <div class="bau-row"><label>Draws during the window<small>No new balls until the announcement</small></label><span class="bau-pill ok">Paused</span></div>
      <div class="bau-row"><label>Multiple valid winners<small>Everyone valid inside the window</small></label><span class="bau-pill ok">Split prize equally</span></div>
      <div class="bau-row"><label>False BINGO penalty<small>Rejected privately · stops spam claims</small></label>
        <select id="bauPen" onchange="bauSet()"><option value="lock5" ${c.v.penalty === 'lock5' ? 'selected' : ''}>Lock BINGO button for 5 draws</option><option value="warn" ${c.v.penalty === 'warn' ? 'selected' : ''}>Warning only</option></select></div>
      <div class="bau-row"><label>After the announcement</label><span class="bau-pill ok">Game ends · winners posted to Slack</span></div>
    </div>
    <div class="info-box" style="margin-top:10px">🛡️ Admin can still <b>Approve now</b> or <b>Reject</b> a claim from 🎱 Game Control before the timer ends.</div>
  </div>

  <div class="flex-row" style="gap:8px;flex-wrap:wrap;margin:-4px 0 16px">
    <button class="btn btn-gold btn-sm" ${saving ? 'disabled' : ''} onclick="bauSave()">${saving ? 'Saving…' : '💾 Save auto settings'}</button>
    ${c.on && ts ? `<button class="btn btn-outline btn-sm" onclick="bauSkip()">⏭️ Skip ${fmtDT(ts).split(',')[0]}'s game</button>` : ''}
    <button class="btn btn-teal btn-sm" onclick="bauStartNow()">▶ Open lobby now (first ball in ${c.lobbyMin} min)</button>
    ${saveMsg ? `<span style="font-size:12px;color:${saveOk ? 'var(--success)' : 'var(--danger)'}">${saveMsg}</span>` : ''}
  </div>`;
}
const val = id => (document.getElementById(id) || {}).value;
const chk = id => !!(document.getElementById(id) || {}).checked;
window.bauSet = () => {
  if(!draft) return;
  draft.on = chk('bauOn'); draft.v.on = chk('bauVOn');
  if(document.getElementById('bauStart')){
    draft.startTime = val('bauStart') || draft.startTime;
    draft.lobbyMin = Math.max(0, Math.min(120, parseInt(val('bauLobby'), 10) || 0));
    if(document.getElementById('bauEvery')) draft.every = Math.max(1, Math.min(60, parseInt(val('bauEvery'), 10) || 4));
    if(document.getElementById('bauEnd')) draft.endTime = val('bauEnd') || draft.endTime;
    draft.pattern = val('bauPat');
    draft.tokenPrize = Math.max(0, parseInt(val('bauTok'), 10) || 0);
    draft.skipHolidays = chk('bauHol'); draft.slack = chk('bauSlack');
  }
  if(document.getElementById('bauFOn')){
    draft.fri.on = chk('bauFOn');
    draft.fri.prize = (val('bauFPrize') || '').trim().slice(0, 40) || 'PHP 300';
    draft.fri.startTime = val('bauFStart') || draft.fri.startTime;
    draft.fri.lobbyMin = Math.max(0, Math.min(240, parseInt(val('bauFLobby'), 10) || 0));
    draft.fri.endTime = val('bauFEnd') || draft.fri.endTime; draft.fri.pace = 'end';
    if(document.getElementById('bauFAnchor')) draft.fri.anchor = val('bauFAnchor') || '';
  }
  if(document.getElementById('bauPen')) draft.v.penalty = val('bauPen');
  saveMsg = 'Unsaved changes'; saveOk = false; renderSettings();
};
window.bauDay = i => { bauSet(); draft.days = draft.days.includes(i) ? draft.days.filter(d => d !== i) : draft.days.concat(i).sort(); renderSettings(); };
window.bauFriWeeks = w => { bauSet(); draft.fri.weeks = w; renderSettings(); };
window.bauPace = p => { bauSet(); draft.pace = p; renderSettings(); };
window.bauWin = m => { bauSet(); draft.v.windowMin = m; renderSettings(); };
async function persist(next, okMsg, closing){
  saving = true; renderSettings();
  next.updatedAt = Date.now();
  if(!closing) next.closed = isClosed();                         // only bauSetClosed changes the ON/OFF switch
  let ok = false;
  for(let i = 0; i < 3 && !ok; i++){
    DB.autoBingo = JSON.parse(JSON.stringify(next));
    await saveDB(); await sleep(1500); await loadDB();
    ok = !!(DB.autoBingo && DB.autoBingo.updatedAt === next.updatedAt);
  }
  saving = false; draft = null; saveOk = ok;
  saveMsg = ok ? okMsg : '⚠ Not saved — another tab overwrote it. Try again.';
  if(ok && typeof adminLog === 'function') adminLog('⏰ BINGO auto settings saved.', 'ok');
  renderSettings();
}
window.bauSave = () => { bauSet(); return persist(draft, '✅ Saved. Every open portal tab picks this up within a minute.'); };
// ── Full BINGO ON/OFF (Admin → ⚙️ GAME SETTINGS) ───────────────────────────
const CLOSED_MSG = 'BINGO is turned OFF. Turn it ON in Game Settings first.';
// Reads the switch straight from the server, so a failed save can never look saved
window.bauReadClosed = async () => {
  const r = await fetch(`${BACKEND_URL}/state`, { cache:'no-store' }); if(!r.ok) throw new Error('Could not reach the BINGO server.');
  const j = await r.json(); if(!j || !Array.isArray(j.players)) throw new Error('Could not read BINGO.');
  return !!(j.autoBingo && j.autoBingo.closed);
};
window.bauSetClosed = async closed => {
  if(!isAdminTab()) return { ok:false, error:'Please log in to admin again.' };
  if(busy || saving) return { ok:false, error:'BINGO is busy. Try again in a few seconds.' };
  await window.bauReadClosed();                                   // stop here if the server can't be reached
  await loadDB();
  if(closed && live(DB.game)) return { ok:false, error:'A game or lobby is open. End it in BINGO Game first, then turn BINGO off.' };
  const next = JSON.parse(JSON.stringify(cfg())); next.closed = !!closed;
  await persist(next, closed ? 'BINGO is OFF.' : 'BINGO is ON.', true);
  renderPlayer(); renderQueue();
  return (await window.bauReadClosed()) === !!closed ? { ok:true } : { ok:false, error:'Another tab overwrote it. Try again.' };
};
if(typeof window.adminStartGame === 'function'){
  const _asg = window.adminStartGame;
  window.adminStartGame = async function(){ await loadDB(); if(isClosed()){ alert(CLOSED_MSG); return; } return _asg.apply(this, arguments); };
}
window.bauSkip = () => { bauSet(); const ts = nextStart(draft); if(!ts) return; draft.skipKey = keyFor(ts); return persist(draft, `⏭️ ${fmtDT(ts)} game skipped.`); };
window.bauUnskip = () => { bauSet(); draft.skipKey = null; return persist(draft, 'Skip removed.'); };
window.bauStartNow = async () => {
  if(isClosed()){ alert(CLOSED_MSG); return; }
  if(live(DB.game)){ alert('May game pa na tumatakbo — tapusin muna.'); return; }
  bauSet(); const c = JSON.parse(JSON.stringify(draft));
  const ts = Date.now() + c.lobbyMin * MIN;
  if(!confirm(`Open the lobby now? First ball at ${fmtT(ts)} PHT, then auto-draw.`)) return;
  await startAuto(ts, 'now-' + Date.now(), c);
  saveMsg = '▶ Lobby open!'; saveOk = true; renderSettings();
  if(typeof refreshAdminGame === 'function') refreshAdminGame();
};

// ── Admin claim queue (BINGO → 🎱 Game Control) ────────────────────────────
function miniCard(g, cl){
  const card = ((g.playerCards || {})[cl.pid] || [])[cl.card - 1]; if(!card) return '';
  const called = new Set(g.calledSet || []);
  return `<div class="bau-mini">${card.grid.map((n, i) => {
    const need = g.pattern.cells[i], hit = n === 'FREE' || called.has(`${LETTERS[i % 5]}${n}`);
    return `<span class="${need ? (hit ? 'h' : 'x') : ''}">${n === 'FREE' ? '★' : n}</span>`;
  }).join('')}</div>`;
}
function renderQueue(){
  const tab = document.getElementById('tab-game'); if(!tab) return;
  let el = document.getElementById('bauQueue');
  if(!el){ el = document.createElement('div'); el.id = 'bauQueue'; const sub = tab.querySelector('.sub-row'); if(sub) sub.after(el); else tab.prepend(el); }
  const g = DB.game, c = cfg();
  const autoChip = live(g) && g.auto ? `<div class="bau-status" style="margin:0 0 12px">🤖 <b>Auto game</b> · ${g.drawnNumbers.length ? `next ball ~${fmtT(g.lastDrawAt + g.auto.intervalMs)}` : `first ball at ${fmtT(g.auto.startAt)}`} PHT · every ${Math.round(g.auto.intervalMs / MIN * 10) / 10} min${g.auto.stopped ? ' · <b>stopped at shift end</b>' : ''}</div>` : '';
  if(!live(g) || !g.claimWin){ el.innerHTML = autoChip + (isClosed() ? `<div class="bau-status off" style="margin:0 0 12px">🔴 <b>BINGO is OFF.</b> Players see "closed" and no game can start. <a href="#" style="color:var(--gold)" onclick="switchAdminTab('gsettings');return false">Open Game Settings</a></div>` : ''); return; }
  const list = claimants(g), left = g.claimWin.end - Date.now();
  el.innerHTML = autoChip + `<div class="panel" style="border-color:rgba(245,200,66,.45)">
    <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center;gap:8px">🔎 BINGO claim window <span style="font-size:12px;color:var(--muted);font-weight:400">${esc(g.pattern.name)} · ball ${g.drawnNumbers.length} of 75</span></div>
    ${list.map(cl => { const ok = claimValid(g, cl); return `<div class="bau-claim"><div><b>${esc(cl.name)}</b> · Card ${cl.card} · ${fmtT(cl.at)} <span class="bau-pill ${ok ? 'ok' : 'bad'}">${ok ? '✓ VALID' : '✗ INVALID'}</span>${miniCard(g, cl)}</div>
      <div style="text-align:right"><button class="btn btn-outline btn-sm" onclick="bauReject('${esc(cl.pid)}')">Reject</button></div></div>`; }).join('') || '<div class="empty-state">No claims.</div>'}
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;gap:10px;flex-wrap:wrap">
      <div class="bau-timer" style="text-align:left">${left > 0 ? mmss(left) : 'Announcing…'}<small>${c.v.on ? 'auto-announce in' : 'auto validate is off'} · ${list.length > 1 ? `${list.length} claims → split prize` : 'more valid claims will split the prize'}</small></div>
      <button class="btn btn-gold btn-sm" onclick="bauApprove()">✅ Approve & announce now</button>
    </div></div>`;
}

// ── Player screens ──────────────────────────────────────────────────────────
function renderClosed(){
  const v = document.getElementById('gpv-bingo'); if(!v) return false;
  const shut = isClosed() && !live(DB.game); v.classList.toggle('bau-shut', shut);
  let card = document.getElementById('bauShut');
  if(shut && !card){ card = document.createElement('div'); card.id = 'bauShut'; card.className = 'gp-card'; card.innerHTML = '<div class="empty-state" style="padding:32px">⏸️ BINGO is closed right now. Balik later!</div>'; v.prepend(card); }
  if(!shut && card) card.remove();
  if(shut) [['gpBingoInfo', 'BINGO is closed right now. Balik later!'], ['gpStatBingo', 'Closed'], ['gpStatBingoSub', 'Balik later!'], ['gpBingoPill', 'Closed'], ['gpTileBingo', 'Closed right now']]
    .forEach(([id, t]) => { const e = document.getElementById(id); if(e && e.textContent !== t) e.textContent = t; });
  return shut;
}
function renderPlayer(){
  const shut = renderClosed();
  const btn = document.getElementById('playerBingoBtn'); if(!btn) return;
  let el = document.getElementById('bauBanner');
  if(!el){ el = document.createElement('div'); el.id = 'bauBanner'; btn.before(el); }
  const g = DB.game;
  if(live(g) && g.claimWin){
    const list = claimants(g), mine = currentPlayer && list.some(cl => cl.pid === currentPlayer.id);
    el.className = 'bau-banner'; el.style.display = '';
    el.innerHTML = `<div>🔎 Checking BINGO claims…</div><div class="big">${mmss(g.claimWin.end - Date.now())}</div>
      <small>${mine ? '✅ Valid ang claim mo! Hintayin ang announcement.' : `Draws paused. May nag-BINGO na! Kung kumpleto rin ang card mo sa mga bolang 'to, i-claim mo na — hati sa premyo. 👀`}</small>`;
    if(mine){ btn.disabled = true; btn.textContent = '✅ Claimed! Checking…'; }
  } else if(live(g) && currentPlayer && lockedUntil(g) > (g.drawnNumbers || []).length){
    const n = lockedUntil(g) - g.drawnNumbers.length;
    el.className = 'bau-banner'; el.style.display = '';
    el.innerHTML = `<div>🔒 BINGO button locked for ${n} more draw${n === 1 ? '' : 's'}</div><small>False BINGO kanina — markahan nang maigi! 😉</small>`;
    btn.disabled = true;
  } else { el.style.display = 'none'; el.innerHTML = ''; }
  // Next auto game on the portal BINGO tiles
  const c = cfg();
  if(!shut && !live(g) && (c.on || podSched() || c.fri.on)){
    const ts = nextStart(c);
    if(ts){
      const sp = specialFor(c, ts);
      const txt = `${sp && sp.kind === 'fri' ? `🏆 Blackout Friday (${c.fri.prize})` : sp ? '🏢 Client Pod Night' : '🤖 Next game'} auto-starts ${fmtDT(ts)} PHT · lobby ${fmtT(ts - lobbyFor(c, ts) * MIN)}`;
      const bi = document.getElementById('gpBingoInfo'); if(bi) bi.textContent = txt;
      const sb = document.getElementById('gpStatBingoSub'); if(sb) sb.textContent = `Auto-start ${fmtT(ts)} PHT`;
      const tb = document.getElementById('gpTileBingo'); if(tb) tb.textContent = `Our main game • auto ${fmtT(ts)} PHT`;
    }
  }
}
if(typeof window.gpRefresh === 'function'){
  const _gr = window.gpRefresh;
  window.gpRefresh = function(){ const r = _gr.apply(this, arguments); try { renderPlayer(); } catch(e){} return r; };
}

// ── Wire up ───────────────────────────────────────────────────────────────
injectSettings();
if(typeof switchAdminTab === 'function'){
  const _sw = window.switchAdminTab;
  window.switchAdminTab = function(name){ const r = _sw.apply(this, arguments); if(name === 'settings'){ draft = null; saveMsg = ''; renderSettings(); } if(name === 'game') renderQueue(); return r; };
}
renderSettings();
setInterval(() => { try { renderPlayer(); if(document.getElementById('tab-game')) renderQueue(); } catch(e){} }, 1000);
setInterval(() => { const a = document.activeElement; if(!(a && a.closest && a.closest('#bauSettings')) && !saving && saveOk !== false) { draft = null; renderSettings(); } }, 60000);
setInterval(tick, 10000);
setTimeout(tick, 5000);
// Tabs that are just sitting (login screen etc.) still keep the game state fresh enough to act
setInterval(() => { if(!busy && ((DB.autoBingo && (DB.autoBingo.on || (DB.game && DB.game.claimWin))) || podSched() || cfg().fri.on)) loadDB().catch(() => {}); }, 30000);
window.bauNextStart = () => { if(isClosed()) return null; const c = cfg(), ts = nextStart(c); const sp = ts && specialFor(c, ts); return ts ? { ts, lobbyAt: ts - lobbyFor(c, ts) * MIN, pod: !!(sp && sp.kind === 'pod'), friday: !!(sp && sp.kind === 'fri') } : null; };
})();
