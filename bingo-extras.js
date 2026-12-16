// ═══════════════════════════════════════════════════════════════════════════
//  bingo-extras.js — 🎉 BINGO Night Extras · SMB Game Portal
//  v1 · 2026-11-29 · load AFTER bingo-auto.js
//
//  What it adds to the BINGO tab (all admin-toggleable in BINGO → ⚙️ Settings):
//   🔮 Hula ng Bola     guess the next ball's letter, stake 1–3 🪙, correct = 3×
//   🍀 Lucky Number     pick one number in the lobby, +5 🪙 if it's drawn
//   🏅 Side prizes      First Line 20 · 4 Corners 20 · X 40 (Blackout games only)
//   💰 Jackpot          Blackout by ball 50 wins the pot · start 100 + 2 per card sold ·
//                       no winner → pot rolls over and the cutoff moves +1 ball
//   ⚡ Power-ups        Bantay 3 (shows missed numbers) · Wild Daub 10 (after ball 40) ·
//                       Doble 5 (next Hula guess pays 6×) — one each per game
//   🔥 Tension meter    anonymous "cards 1/2/3 away" + optional anonymous Slack alerts
//   😂 Reactions        emoji reactions on every ball + a context hype line
//   🐾 Pet cheers       your pet watches your cards and cheers
//   🏢 Client Pod Night every THURSDAY shift: lobby + Slack at 10 PM PHT, first ball at
//                       12 MN PHT (needs bingo-auto.js v1.1). Pod with the best average
//                       correct marks per member splits the team pot (150 🪙).
//
//  Storage — no new backend:
//   • Per-player data lives in DB.game.playerMarks[pid] under non-card keys
//     (xh hula · xl lucky · xu power-ups · xs side claims · xr reactions · xpaid payouts).
//     playerMarks is union-merged by /state/merge, so nothing gets lost between tabs.
//   • Shared per-game data lives in playerMarks['__bx'] (draw times, side winners, alerts).
//   • Settings: DB.bxCfg · pod assignments: DB.bxPods · jackpot: DB.bxJackpot.
//   • Tokens move with the same /give-tokens endpoint the token-prize payout already uses:
//     stakes + power-ups go player → admin pool, payouts go admin pool → player.
//   • Payouts run in the tab that draws the ball (admin or the Auto Start host) and at game end.
// ═══════════════════════════════════════════════════════════════════════════
(function(){
'use strict';
if(typeof DB === 'undefined' || typeof saveDB !== 'function' || typeof loadDB !== 'function') return;

const esc = s => (typeof escapeHtml === 'function' ? escapeHtml(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const MIN = 60000;
const BX = '__bx';
const LET = typeof LETTERS !== 'undefined' ? LETTERS : ['B','I','N','G','O'];
const POOL = () => (typeof ADMIN_AWARD_FROM_ID !== 'undefined' ? ADMIN_AWARD_FROM_ID : 'default_25');
const REACTS = ['🔥','😱','😂','🙏','💀'];
const DOW = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

// ── Settings ────────────────────────────────────────────────────────────────
const DEF = {
  hula:{ on:true, max:3, mult:3 },
  lucky:{ on:true, bonus:5 },
  side:{ on:true, line:20, corners:20, x:40 },
  jackpot:{ on:true, seed:100, share:2, cutoff:50 },
  pups:{ on:true, bantay:3, wild:10, wildAfter:40, doble:5 },
  tension:{ on:true, slack:true },
  react:{ on:true },
  pet:{ on:true },
  pod:{ on:true, dow:4, startTime:'00:00', lobbyMin:120, pot:150, minMembers:2,
        names:['Beltline','G Squared','H2H + Bug Busters + SC'] },
};
const clone = o => JSON.parse(JSON.stringify(o));
function cfg(){
  const s = DB.bxCfg || {}, c = clone(DEF);
  Object.keys(c).forEach(k => { if(s[k] && typeof s[k] === 'object') Object.assign(c[k], s[k]); });
  if(!Array.isArray(c.pod.names) || !c.pod.names.length) c.pod.names = DEF.pod.names.slice();
  return c;
}
window.bxPodSchedule = () => { const p = cfg().pod; return { on:!!p.on, dow:p.dow, startTime:p.startTime, lobbyMin:p.lobbyMin }; };

// ── Small helpers ───────────────────────────────────────────────────────────
const me = () => (typeof currentPlayer !== 'undefined' && currentPlayer) ? currentPlayer : null;
const live = g => !!(g && g.active && !g.ended);
const isAdminTab = () => typeof _adminPinSession !== 'undefined' && !!_adminPinSession;
const nDrawn = g => ((g && g.drawnNumbers) || []).length;
const isBlackout = p => !!(p && Array.isArray(p.cells) && p.cells.length === 25 && p.cells.every(Boolean));
const fullAt = (grid, i) => `${LET[i % 5]}${grid[i]}`;
const letterOf = n => LET[Math.min(4, Math.floor((Number(n) - 1) / 15))];
const nameOf = pid => { const p = (DB.players || []).find(x => x.id === pid); return p ? p.name : 'Bayani'; };
const fmtT = t => new Date(t).toLocaleTimeString('en-US', { timeZone:'Asia/Manila', hour:'numeric', minute:'2-digit' });
const fmtDT = t => new Date(t).toLocaleString('en-US', { timeZone:'Asia/Manila', weekday:'short', month:'short', day:'numeric', hour:'numeric', minute:'2-digit' });
const pick = a => a[Math.floor(Math.random() * a.length)];
function log(msg, kind){ try { if(typeof playerLog === 'function' && me()) playerLog(msg, kind || 'info'); } catch(e){} }
function alog(msg, kind){ try { if(typeof adminLog === 'function') adminLog(msg, kind || 'info'); } catch(e){} }
function slack(text){ try { if(typeof postToSlack === 'function') return postToSlack(text); } catch(e){} }

function pmOf(g, pid){ if(!g.playerMarks) g.playerMarks = {}; if(!g.playerMarks[pid]) g.playerMarks[pid] = {}; return g.playerMarks[pid]; }
function bag(g, pid, key){ const m = pmOf(g, pid); if(!m[key] || typeof m[key] !== 'object') m[key] = {}; return m[key]; }
const read = (g, pid, key) => ((g && g.playerMarks && g.playerMarks[pid] && g.playerMarks[pid][key]) || {});
const sys = (g, key) => bag(g, BX, key);
const sysRead = (g, key) => read(g, BX, key);
const playerIds = g => Object.keys((g && g.playerMarks) || {}).filter(pid => pid !== BX);
const cardsOf = (g, pid) => ((g && g.playerCards && g.playerCards[pid]) || []);
const marksOf = (g, pid, ci) => (read(g, pid, String(ci)));

// Wild Daub cells: "ci:cell"
function wildOf(g, pid){ const w = read(g, pid, 'xu').wild; if(!w) return null; const [ci, cell] = String(w).split(':').map(Number); return { ci, cell }; }

// ── Token moves (same /give-tokens endpoint the token-prize payout uses) ────
async function giveTokens(from, to, amount, reason){
  const r = await fetch(`${BACKEND_URL}/give-tokens`, { method:'POST', headers:{ 'Content-Type':'application/json' },
    body: JSON.stringify({ fromPlayerId:from, toPlayerId:to, amount, reason:reason || 'bingo_extras' }) });
  let j = {}; try { j = await r.json(); } catch(e){}
  if(!r.ok || !j.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function spend(amount, reason){
  const p = me(); if(!p) throw new Error('Not logged in');
  if(Number(_myTokenBalance || 0) < amount) throw new Error(`Kulang ang tokens — kailangan ng ${amount} 🪙.`);
  const j = await giveTokens(p.id, POOL(), amount, 'bingo_' + (reason || 'extras'));
  if(j.fromBalance !== undefined && j.fromBalance !== null){ try { _myTokenBalance = j.fromBalance; } catch(e){} }
  try { if(typeof refreshTokenBalance === 'function') refreshTokenBalance(); } catch(e){}
  return j;
}
// 🧪 Fusion Lab: a fused pet with the matching ability makes one power-up free per game (not in Blackout)
const fzHas = (k, g) => { try { return !!(window.FUSION && window.FUSION.hasFree(k, g) && !isBlackout(g && g.pattern)); } catch(e){ return false; } };
// Not eligible → false (normal paid use). Eligible but unconfirmed → throws, so the power-up is cancelled
// with no charge (never turn an unconfirmed free use into a paid one).
async function fzFree(k, g){ if(!fzHas(k, g)) return false; return await window.FUSION.freePup(k, g, isBlackout(g.pattern)); }
async function refundSelf(amount){ try { const p = me(); if(p && amount > 0){ await giveTokens(POOL(), p.id, amount, 'bingo_refund'); if(typeof refreshTokenBalance === 'function') refreshTokenBalance(); } } catch(e){ alog(`⚠️ Refund of ${amount} failed — award manually.`, 'err'); } }
async function payMany(list){ // [{pid, amount, why}] → names that got paid
  const ok = [], bad = [];
  for(const it of list){
    if(!it.amount || it.amount < 1) continue;
    try { await giveTokens(POOL(), it.pid, it.amount, 'bingo_' + it.why); ok.push(it); }
    catch(e){ bad.push(Object.assign({ err:e.message }, it)); }
  }
  if(bad.length){
    alog(`⚠️ Extras payout failed — award manually: ${bad.map(b => `${nameOf(b.pid)} ${b.amount} (${b.why})`).join(', ')}`, 'err');
    const g = DB.game;
    if(g){ const f = sys(g, 'f'); bad.forEach(b => { f[`${b.why}:${b.pid}`] = `${b.amount}`; }); }
  }
  // Refresh balances so this tab's next save can't write pre-payout balances back
  if(ok.length && typeof syncTokensFromServer === 'function'){ try { await syncTokensFromServer(); } catch(e){} }
  return ok;
}

// ── Patterns for side prizes ────────────────────────────────────────────────
const LINES = [];
for(let r = 0; r < 5; r++) LINES.push([0,1,2,3,4].map(c => r * 5 + c));
for(let c = 0; c < 5; c++) LINES.push([0,1,2,3,4].map(r => r * 5 + c));
LINES.push([0,6,12,18,24], [4,8,12,16,20]);
const SIDE = [
  { key:'line', name:'First Line', sets:LINES, mini:[0,1,2,3,4] },
  { key:'corners', name:'4 Corners', sets:[[0,4,20,24]], mini:[0,4,20,24] },
  { key:'x', name:'X', sets:[[0,4,6,8,12,16,18,20,24]], mini:[0,4,6,8,12,16,18,20,24] },
];
// A card cell counts if it's FREE, or the player MARKED it and it was drawn (or it's their Wild Daub cell)
function cellOk(g, pid, ci, i, drawnSet, wild){
  const grid = cardsOf(g, pid)[ci].grid;
  if(grid[i] === 'FREE') return true;
  const mk = marksOf(g, pid, ci);
  if(!(mk[String(i)] || mk[i])) return false;
  if(wild && wild.ci === ci && wild.cell === i) return true;
  return drawnSet.has(fullAt(grid, i));
}
function sideHit(g, pid, prize, drawnSet){ // → card index or -1
  const cards = cardsOf(g, pid), wild = wildOf(g, pid);
  for(let ci = 0; ci < cards.length; ci++){
    if(!cards[ci] || !cards[ci].grid) continue;
    if(prize.sets.some(set => set.every(i => cellOk(g, pid, ci, i, drawnSet, wild)))) return ci;
  }
  return -1;
}
const drawnSetUpTo = (g, b) => new Set((g.drawnNumbers || []).slice(0, b).map(x => x.full));
const sideOn = (g, c) => !!(c.side.on && g && isBlackout(g.pattern));

// ── Wild Daub: the starred cell counts as drawn when validating that card ───
if(typeof window.checkWin === 'function'){
  const _cw = window.checkWin;
  window.checkWin = function(grid, pattern, calledSet){
    try {
      const g = DB.game;
      if(g && Array.isArray(grid) && calledSet instanceof Set){
        const sig = grid.join(',');
        for(const pid of playerIds(g)){
          const w = wildOf(g, pid); if(!w) continue;
          const card = cardsOf(g, pid)[w.ci];
          if(card && card.grid && card.grid.join(',') === sig){
            const s = new Set(calledSet); s.add(fullAt(grid, w.cell));
            return _cw.call(this, grid, pattern, s);
          }
        }
      }
    } catch(e){}
    return _cw.apply(this, arguments);
  };
}

// ── Tension: how far each card is from tonight's main pattern (drawn balls only) ──
function tension(g){
  const out = { c1:0, c2:0, c3:0, closest:null, cards:0 };
  if(!g || !g.pattern) return out;
  const called = new Set(g.calledSet || []);
  Object.values(g.playerCards || {}).forEach(cards => (cards || []).forEach(card => {
    if(!card || !card.grid) return;
    out.cards++;
    let need = 0;
    g.pattern.cells.forEach((on, i) => { if(on && card.grid[i] !== 'FREE' && !called.has(fullAt(card.grid, i))) need++; });
    if(need === 1) out.c1++; else if(need === 2) out.c2++; else if(need === 3) out.c3++;
    if(need > 0 && (out.closest === null || need < out.closest)) out.closest = need;
  }));
  return out;
}

// ── Jackpot ────────────────────────────────────────────────────────────────
function jackpotState(g){
  const c = cfg().jackpot, J = DB.bxJackpot || {};
  const carry = Number.isFinite(J.carry) ? J.carry : c.seed;
  const cutoff = Number.isFinite(J.cutoff) ? J.cutoff : c.cutoff;
  const bought = g && J.gid !== g.id ? Object.values(g.cardPurchases || {}).reduce((a, n) => a + (Number(n) || 0), 0) : 0;
  return { pot: carry + bought * c.share, cutoff, carry, bought };
}

// ── Pods ───────────────────────────────────────────────────────────────────
const podOf = pid => (DB.bxPods || {})[pid] || null;
function podScores(g){
  const c = cfg().pod, called = new Set((g && g.calledSet) || []);
  const pods = {}; c.names.forEach(n => { pods[n] = { name:n, pts:0, members:[], playing:0 }; });
  Object.entries(DB.bxPods || {}).forEach(([pid, pod]) => {
    if(!pods[pod]) return;
    const p = (DB.players || []).find(x => x.id === pid);
    if(p && p.active === false) return;
    const cards = cardsOf(g, pid), wild = wildOf(g, pid);
    let pts = 0;
    cards.forEach((card, ci) => {
      if(!card || !card.grid) return;
      const mk = marksOf(g, pid, ci);
      card.grid.forEach((v, i) => {
        if(v === 'FREE' || !(mk[String(i)] || mk[i])) return;
        if(called.has(fullAt(card.grid, i)) || (wild && wild.ci === ci && wild.cell === i)) pts++;
      });
    });
    pods[pod].members.push({ pid, pts, playing:cards.length > 0 });
    if(cards.length){ pods[pod].playing++; pods[pod].pts += pts; }
  });
  return Object.values(pods).map(p => Object.assign(p, { avg: p.playing ? Math.round(p.pts / p.playing * 10) / 10 : 0,
    eligible: p.playing >= c.minMembers })).sort((a, b) => (b.eligible - a.eligible) || (b.avg - a.avg));
}
window.bxPodSlack = g => {
  const c = cfg().pod;
  const rows = c.names.map(n => { const m = Object.entries(DB.bxPods || {}).filter(([, v]) => v === n).map(([pid]) => nameOf(pid)); return m.length ? `• *${n}* (${m.length}): ${m.join(', ')}` : null; }).filter(Boolean);
  return `🏢 *CLIENT POD NIGHT!* 🏢\nBawat tamang mark mo = 1 point para sa pod mo. Ang pod na may pinakamataas na *average per member* ang maghahati sa *${c.pot} 🪙 team pot*!\n` +
    (rows.length ? rows.join('\n') : '_Wala pang naka-assign na pods — admin, i-set sa BINGO → Settings._') +
    `\n\n⏳ 2 oras para mag-RSVP, mag-generate ng cards at mag-ready. Unang bola: 12 MN PHT! 🎱`;
};

// ════════════════════════════════════════════════════════════
//  SETTLEMENT — runs in the tab that just drew a ball
// ════════════════════════════════════════════════════════════
let settling = false;
async function settleDraw(){
  const g = DB.game; if(!live(g)) return;
  const c = cfg(), n = nDrawn(g); if(!n) return;
  const t = sys(g, 't');
  if(!t[String(n - 1)]) t[String(n - 1)] = String(g.lastDrawAt || Date.now());
  const pays = [], hulaWins = [], luckyWins = [], called = new Set(g.calledSet || []);

  for(const pid of playerIds(g)){
    const xh = read(g, pid, 'xh'), paid = read(g, pid, 'xpaid');
    // 🔮 Hula: settle every guess for a ball that's already out
    Object.entries(xh).forEach(([k, v]) => {
      const ki = Number(k); if(!(ki < n) || paid['h' + k]) return;
      const [letter, stakeS, flag, atS] = String(v).split('|');
      const stake = Math.max(1, Math.min(c.hula.max, Number(stakeS) || 1)), at = Number(atS) || 0;
      const drawTs = Number(t[k]) || 0, ball = g.drawnNumbers[ki];
      const pd = bag(g, pid, 'xpaid');
      if(at && drawTs && at > drawTs){ pd['h' + k] = 'r'; pays.push({ pid, amount:stake, why:'hula-refund' }); return; } // guessed after the ball was out → refund
      if(ball && ball.letter === letter){
        const mult = flag === 'd' ? c.hula.mult * 2 : c.hula.mult;
        pd['h' + k] = 'w'; pays.push({ pid, amount:stake * mult, why:'hula' }); hulaWins.push(`${nameOf(pid)} (+${stake * mult}${flag === 'd' ? ' Doble!' : ''})`);
      } else pd['h' + k] = 'l';
    });
    // 🍀 Lucky Number
    const xl = read(g, pid, 'xl');
    if(c.lucky.on && xl.n && !paid.l && called.has(xl.n) && cardsOf(g, pid).length){
      const first = Number(t['0']) || 0, at = Number(xl.at) || 0;
      bag(g, pid, 'xpaid').l = (!first || at <= first) ? '1' : 'late';
      if(bag(g, pid, 'xpaid').l === '1'){ pays.push({ pid, amount:c.lucky.bonus, why:'lucky' }); luckyWins.push(`${nameOf(pid)} (${xl.n})`); }
    }
  }
  const sideMsgs = settleSide(g, c, false, pays);

  // 🔥 Anonymous tension alerts
  let tensionMsg = null;
  if(c.tension.on && c.tension.slack && !g.claimWin){
    const T = tension(g), a = sys(g, 'a'), last1 = Number(a.c1) || 0;
    if(T.c1 > last1){ a.c1 = String(T.c1); tensionMsg = T.c1 === 1 ? `🔥 *May isang card na ISANG NUMERO na lang para sa ${g.pattern.name}!* Sino kaya 'yan? 👀 Bantayan ang bawat bola!` : `🔥🔥 *${T.c1} cards na ang isang numero na lang!* Kabado na ba kayo? 😱`; }
    else if(T.c2 > 0 && !a.c2){ a.c2 = '1'; tensionMsg = `😱 *${T.c2} card${T.c2 === 1 ? '' : 's'} na ang 2 numbers away sa ${g.pattern.name}!* Umiinit na ang laban… 🌡️`; }
  }

  await saveDB();
  await sleep(1500);                                   // let the save land before moving tokens
  const failed = await payMany(pays).then(ok => ok.length < pays.filter(x => x.amount > 0).length);
  if(failed){ const f = clone(sysRead(DB.game, 'f')); await afterTransfer(); if(DB.game){ Object.assign(sys(DB.game, 'f'), f); await saveDB(); } }
  const ball = g.drawnNumbers[n - 1];
  const lines = [];
  if(hulaWins.length) lines.push(`🔮 *Hula ng Bola — ${ball.letter}!* Tumama sina ${hulaWins.join(', ')} 🎯`);
  if(luckyWins.length) lines.push(`🍀 *Lucky Number!* Lumabas ang lucky number nina ${luckyWins.join(', ')} → +${c.lucky.bonus} 🪙`);
  sideMsgs.forEach(m => lines.push(m));
  if(tensionMsg) lines.push(tensionMsg);
  if(lines.length) slack(lines.join('\n\n'));
}

// Side prizes: the earliest valid claim wins; claims on the same ball split. A prize is
// settled once the next ball is out (so same-ball claims can still come in) or at game end.
function settleSide(g, c, ended, pays){
  const msgs = []; if(!sideOn(g, c)) return msgs;
  const n = nDrawn(g), won = sys(g, 's');
  for(const prize of SIDE){
    if(won[prize.key]) continue;
    const valid = [];
    for(const pid of playerIds(g)){
      const raw = read(g, pid, 'xs')[prize.key]; if(!raw) continue;
      const [atS, bS] = String(raw).split('|'); const b = Number(bS) || 0;
      if(sideHit(g, pid, prize, drawnSetUpTo(g, b)) >= 0) valid.push({ pid, b, at:Number(atS) || 0 });
    }
    if(!valid.length) continue;
    const minB = Math.min(...valid.map(v => v.b));
    if(!ended && !(n > minB)) continue;
    const winners = valid.filter(v => v.b === minB), amt = Number(c.side[prize.key]) || 0;
    const share = Math.floor(amt / winners.length), rem = amt - share * winners.length;
    won[prize.key] = winners.map(w => w.pid).join(',') + '|' + minB;
    winners.forEach((w, i) => { bag(g, w.pid, 'xpaid')['s' + prize.key] = '1'; pays.push({ pid:w.pid, amount:share + (i === 0 ? rem : 0), why:'side-' + prize.key }); });
    msgs.push(`🏅 *Side prize: ${prize.name}!* ${winners.map(w => nameOf(w.pid)).join(' & ')} → +${amt} 🪙${winners.length > 1 ? ' (hati)' : ''} · ball ${minB}. ✅ _Validated._`);
  }
  return msgs;
}

// Game end: last side prizes, refund unplayed Hula guesses, jackpot, Pod Night pot
async function settleEnd(winnerNames){
  const g = DB.game; if(!g || !g.id || settling) return;
  const J0 = DB.bxJackpot || {};
  if(J0.gid === g.id) return;
  settling = true;
  try {
    const c = cfg(), n = nDrawn(g), pays = [], lines = [];
    lines.push(...settleSide(g, c, true, pays));
    for(const pid of playerIds(g)){
      const xh = read(g, pid, 'xh'), paid = read(g, pid, 'xpaid');
      Object.entries(xh).forEach(([k, v]) => {
        if(Number(k) < n || paid['h' + k]) return;
        bag(g, pid, 'xpaid')['h' + k] = 'r';
        pays.push({ pid, amount:Math.max(1, Number(String(v).split('|')[1]) || 1), why:'hula-refund' });
      });
    }
    // 💰 Jackpot
    const js = jackpotState(g), jc = c.jackpot;
    let J = { carry:js.pot, cutoff:js.cutoff, gid:g.id, last:null };
    if(jc.on && isBlackout(g.pattern)){
      const wins = (winnerNames || []).map(nm => (DB.players || []).find(p => p.name === nm)).filter(Boolean);
      if(wins.length && n <= js.cutoff){
        const share = Math.floor(js.pot / wins.length), rem = js.pot - share * wins.length;
        wins.forEach((p, i) => pays.push({ pid:p.id, amount:share + (i === 0 ? rem : 0), why:'jackpot' }));
        lines.push(`💰💰 *JACKPOT!!!* Blackout sa ball ${n} (cutoff ${js.cutoff}) → *${js.pot} 🪙* para kay ${wins.map(p => p.name).join(' & ')}! 🎉`);
        J = { carry:jc.seed, cutoff:jc.cutoff, gid:g.id, last:{ pot:js.pot, at:Date.now(), names:wins.map(p => p.name) } };
      } else {
        J.cutoff = js.cutoff + 1;
        lines.push(`💰 Walang Blackout by ball ${js.cutoff} — ang jackpot ay *${js.pot} 🪙* na, at ang bagong cutoff ay *ball ${J.cutoff}*. Lalaki pa 'yan! 📈`);
      }
    }
    // 🏢 Pod Night
    if(g.pod && c.pod.on){
      const sc = podScores(g).filter(p => p.eligible);
      if(sc.length){
        const top = sc[0].avg, best = sc.filter(p => p.avg === top);
        const members = best.flatMap(p => p.members.filter(m => m.playing));
        const share = Math.floor(c.pod.pot / Math.max(1, members.length)), rem = c.pod.pot - share * members.length;
        members.forEach((m, i) => pays.push({ pid:m.pid, amount:share + (i === 0 ? rem : 0), why:'pod' }));
        lines.push(`🏢 *Client Pod Night winner: ${best.map(p => p.name).join(' & ')}!* (${top} pts per member) → ${c.pod.pot} 🪙 team pot, ${share} 🪙 each para kina ${members.map(m => nameOf(m.pid)).join(', ')} 🎉\n` +
          sc.map((p, i) => `${i + 1}. ${p.name} — ${p.avg} avg (${p.playing} played)`).join('\n'));
      } else lines.push(`🏢 Pod Night: walang pod na umabot sa ${c.pod.minMembers}+ players — walang team pot ngayon.`);
    }
    await saveDB();
    for(let i = 0; i < 3; i++){
      DB.bxJackpot = clone(J); await saveDB(); await sleep(1200); await loadDB();
      if(DB.bxJackpot && DB.bxJackpot.gid === g.id) break;
    }
    await sleep(1500);
    await payMany(pays);
    if(lines.length) slack(lines.join('\n\n'));
  } catch(e){ console.warn('[bingo-extras] settleEnd', e); }
  finally { settling = false; }
}

// ── Hooks into the draw + game end ──────────────────────────────────────────
if(typeof window.adminDrawNumber === 'function'){
  const _draw = window.adminDrawNumber;
  window.adminDrawNumber = async function(){
    const g0 = DB.game, gid = g0 && g0.id, before = nDrawn(g0);
    const r = await _draw.apply(this, arguments);
    try {
      const g = DB.game;
      if(g && g.id === gid){
        if(g.ended && g.noWinner) await settleEnd([]);
        else if(nDrawn(g) > before) await settleDraw();
      }
    } catch(e){ console.warn('[bingo-extras] settleDraw', e); }
    return r;
  };
}
if(typeof window.adminEndGame === 'function'){
  const _end = window.adminEndGame;
  window.adminEndGame = async function(winnersInput){
    const g0 = DB.game, wasLive = live(g0);
    const r = await _end.apply(this, arguments);
    try {
      if(wasLive && DB.game && DB.game.ended && DB.game.id === g0.id){
        const names = Array.isArray(winnersInput) ? winnersInput.filter(Boolean) : (winnersInput ? [winnersInput] : []);
        await settleEnd(names);
      }
    } catch(e){ console.warn('[bingo-extras] settleEnd', e); }
    return r;
  };
}

// ════════════════════════════════════════════════════════════
//  PLAYER ACTIONS
// ════════════════════════════════════════════════════════════
let ui = { letter:null, stake:1, busy:false, wild:false, msg:null, luckyDraft:'' };
const flash = (text, kind) => { ui.msg = { text, kind:kind || 'ok', at:Date.now() }; render(true); };

async function fresh(){ try { await loadDB(); } catch(e){} return DB.game; }
// The state backend and /give-tokens both rewrite the same stored state. A save sent at the
// same moment as a token transfer can undo the transfer, so after moving tokens we wait a
// beat and reload before saving (tested live: back-to-back calls lost a 1-token stake).
async function afterTransfer(){ await sleep(1500); try { await loadDB(); } catch(e){} }
// DB.game is replaced by every poll — after any await, write to the CURRENT game object
function cur(g0){ const g = DB.game; if(!g || !g0 || g.id !== g0.id) throw new Error('Nagbago ang game — try ulit.'); return g; }

window.bxHulaLetter = l => { ui.letter = l; render(true); };
window.bxHulaStake = s => { ui.stake = s; render(true); };
window.bxHulaLock = async () => {
  const p = me(), c = cfg(); if(!p || ui.busy || !ui.letter) return;
  const shown = nDrawn(DB.game); let charged = 0;
  ui.busy = true; render(true);
  try {
    const g = await fresh();
    if(!live(g) || g.claimWin) throw new Error('Sarado ang Hula ngayon.');
    const k = nDrawn(g);
    if(k !== shown) throw new Error('May bagong bola na! Tingnan muna, tapos pumili ulit.');
    if(k >= 75) throw new Error('Wala nang bola.');
    if(read(g, p.id, 'xh')[String(k)]) throw new Error('May hula ka na para sa susunod na bola.');
    const stake = Math.max(1, Math.min(c.hula.max, ui.stake));
    await spend(stake, 'hula'); charged = stake;
    await afterTransfer();
    const g2 = cur(g), xu = read(g2, p.id, 'xu'), doble = xu.doble === 'ready';
    bag(g2, p.id, 'xh')[String(k)] = `${ui.letter}|${stake}|${doble ? 'd' : ''}|${Date.now()}`;
    if(doble) bag(g2, p.id, 'xu').doble = 'used:' + k;
    await saveDB();
    charged = 0;
    flash(`🔮 Locked: ${ui.letter} for ${stake} 🪙 — panalo ${stake * c.hula.mult * (doble ? 2 : 1)} 🪙 kapag ${ui.letter} ang susunod na bola.`);
    ui.letter = null;
  } catch(e){ if(charged) await refundSelf(charged); flash(e.message + (charged ? ' (Tokens refunded.)' : ''), 'err'); }
  finally { ui.busy = false; render(true); }
};

window.bxLuckyLock = async () => {
  const p = me(); if(!p || ui.busy) return;
  const num = parseInt((document.getElementById('bxLuckyIn') || {}).value, 10);
  if(!(num >= 1 && num <= 75)){ flash('Pumili ng number mula 1 hanggang 75.', 'err'); return; }
  ui.busy = true; render(true);
  try {
    const g = await fresh();
    if(!live(g) || nDrawn(g) > 0) throw new Error('Sarado na ang Lucky Number — bago lang ang unang bola.');
    if(read(g, p.id, 'xl').n) throw new Error('May Lucky Number ka na.');
    const xl = bag(g, p.id, 'xl'); xl.n = `${letterOf(num)}${num}`; xl.at = String(Date.now());
    await saveDB();
    flash(`🍀 Lucky Number mo: ${letterOf(num)}-${num}. +${cfg().lucky.bonus} 🪙 kapag lumabas!`);
  } catch(e){ flash(e.message, 'err'); }
  finally { ui.busy = false; render(true); }
};

window.bxPower = async kind => {
  const p = me(), c = cfg(); if(!p || ui.busy) return;
  const g0 = DB.game; if(!live(g0)) return;
  const xu0 = read(g0, p.id, 'xu');
  if(kind === 'wild'){
    if(xu0.wild) return;
    if(nDrawn(g0) < c.pups.wildAfter){ flash(`Wild Daub unlocks at ball ${c.pups.wildAfter}.`, 'err'); return; }
    ui.wild = !ui.wild; render(true); decorateCards();
    if(ui.wild) flash(`⭐ Wild Daub: i-tap ang kahit anong unmarked number sa card mo (${c.pups.wild} 🪙). Tap ulit ang button para i-cancel.`);
    return;
  }
  ui.busy = true; render(true); let charged = 0;
  try {
    const g = await fresh(); if(!live(g)) throw new Error('Walang live game.');
    const xu = read(g, p.id, 'xu');
    if(kind === 'bantay'){
      if(xu.bantay) throw new Error('Nagamit mo na ang Bantay ngayong game.');
      if(await fzFree('bantay', g)) flash('🧬 Free Bantay from your fused pet!');
      else { await spend(c.pups.bantay, 'bantay'); charged = c.pups.bantay; await afterTransfer(); }
      const g2 = cur(g);
      bag(g2, p.id, 'xu').bantay = String(nDrawn(g2));
      await saveDB();
      charged = 0;
      const miss = missedCells(DB.game, p.id).length;
      flash(miss ? `🛡️ Bantay: ${miss} drawn number${miss === 1 ? '' : 's'} ang hindi mo pa na-mark — naka-pula na sa card mo!` : '🛡️ Bantay: walang na-miss. Galing!', miss ? 'err' : 'ok');
      decorateCards();
    } else if(kind === 'doble'){
      if(xu.doble) throw new Error('Nagamit mo na ang Doble ngayong game.');
      if(await fzFree('doble', g)) flash('🧬 Free Doble from your fused pet!');
      else { await spend(c.pups.doble, 'doble'); charged = c.pups.doble; await afterTransfer(); }
      bag(cur(g), p.id, 'xu').doble = 'ready';
      await saveDB();
      charged = 0;
      flash(`✖️2 Doble ready! Ang susunod mong Hula ng Bola ay ${c.hula.mult * 2}× ang bayad.`);
    }
  } catch(e){ if(charged) await refundSelf(charged); flash(e.message + (charged ? ' (Tokens refunded.)' : ''), 'err'); }
  finally { ui.busy = false; render(true); }
};

async function useWild(ci, cell){
  const p = me(), c = cfg(); if(!p || ui.busy) return;
  ui.busy = true; let charged = 0;
  try {
    const g = await fresh(); if(!live(g)) throw new Error('Walang live game.');
    if(read(g, p.id, 'xu').wild) throw new Error('Nagamit mo na ang Wild Daub.');
    const card = cardsOf(g, p.id)[ci]; if(!card || card.grid[cell] === 'FREE') throw new Error('Pumili ng number cell.');
    const mk = marksOf(g, p.id, ci); if(mk[String(cell)]) throw new Error('Naka-mark na ang number na iyan — pumili ng hindi pa naka-mark.');
    if(!(await fzFree('wild', g))){ await spend(c.pups.wild, 'wild_daub'); charged = c.pups.wild; await afterTransfer(); }
    const g2 = cur(g);
    bag(g2, p.id, 'xu').wild = `${ci}:${cell}`;
    bag(g2, p.id, String(ci))[String(cell)] = '⭐';
    await saveDB({ playerId:p.id, cardIndex:ci, cellIndex:cell, mark:'⭐' });
    charged = 0; ui.wild = false;
    flash(`⭐ Wild Daub sa ${fullAt(card.grid, cell)} — counted na 'yan sa card mo!`);
    try { if(typeof refreshPlayerScreen === 'function') await refreshPlayerScreen(); } catch(e){}
  } catch(e){ ui.wild = false; if(charged) await refundSelf(charged); flash(e.message + (charged ? ' (Tokens refunded.)' : ''), 'err'); }
  finally { ui.busy = false; render(true); decorateCards(); }
}

window.bxSideClaim = async key => {
  const p = me(); if(!p || ui.busy) return;
  const prize = SIDE.find(s => s.key === key); if(!prize) return;
  ui.busy = true; render(true);
  try {
    const g = await fresh(); if(!live(g)) throw new Error('Walang live game.');
    if(sysRead(g, 's')[key]) throw new Error(`May nanalo na sa ${prize.name}.`);
    if(read(g, p.id, 'xs')[key]) throw new Error('Naka-claim ka na — hintayin ang susunod na bola.');
    const b = nDrawn(g);
    if(sideHit(g, p.id, prize, drawnSetUpTo(g, b)) < 0) throw new Error(`Hindi pa kumpleto ang ${prize.name} — dapat naka-mark AT natawag na ang bawat number.`);
    bag(g, p.id, 'xs')[key] = `${Date.now()}|${b}`;
    await saveDB();
    flash(`✅ ${prize.name} claim sent! Validated sa susunod na bola — kapag may kasabay ka sa ball ${b}, hati kayo.`);
  } catch(e){ flash(e.message, 'err'); }
  finally { ui.busy = false; render(true); }
};

window.bxReact = async emo => {
  const p = me(), g = DB.game; if(!p || !live(g)) return;
  const k = String(nDrawn(g)), xr = bag(g, p.id, 'xr');
  xr[k] = xr[k] === emo ? '' : emo;
  render(true);
  try { await saveDB(); } catch(e){}
};

// ── Card decorations: Bantay highlights + Wild Daub mode ────────────────────
function missedCells(g, pid){
  const out = [], called = new Set(g.calledSet || []);
  cardsOf(g, pid).forEach((card, ci) => {
    if(!card || !card.grid) return;
    const mk = marksOf(g, pid, ci);
    card.grid.forEach((v, i) => { if(v !== 'FREE' && called.has(fullAt(card.grid, i)) && !(mk[String(i)] || mk[i])) out.push(`${ci}:${i}`); });
  });
  return out;
}
function decorateCards(){
  const wrap = document.getElementById('playerCardsWrap'), p = me(), g = DB.game; if(!wrap || !p) return;
  wrap.classList.toggle('bx-wildmode', !!ui.wild);
  const xu = g ? read(g, p.id, 'xu') : {};
  const missed = (g && xu.bantay) ? new Set(missedCells(g, p.id)) : new Set();
  const wild = g ? wildOf(g, p.id) : null;
  wrap.querySelectorAll('[data-cell]').forEach(el => {
    const key = `${el.dataset.card}:${el.dataset.cell}`;
    el.classList.toggle('bx-missed', missed.has(key));
    el.classList.toggle('bx-wild', !!(wild && key === `${wild.ci}:${wild.cell}`));
  });
}
document.addEventListener('click', e => {
  const cell = e.target.closest && e.target.closest('#playerCardsWrap [data-cell]');
  if(!cell) return;
  const ci = parseInt(cell.dataset.card, 10), i = parseInt(cell.dataset.cell, 10);
  const p = me(), g = DB.game; if(!p || !g) return;
  const wild = wildOf(g, p.id);
  if(wild && wild.ci === ci && wild.cell === i){ e.stopPropagation(); e.preventDefault(); flash('⭐ Wild Daub cell — hindi na ito matatanggal.', 'err'); return; }
  if(ui.wild){ e.stopPropagation(); e.preventDefault(); useWild(ci, i); }
}, true);

// ════════════════════════════════════════════════════════════
//  PLAYER UI
// ════════════════════════════════════════════════════════════
const css = document.createElement('style');
css.textContent = `
#bxLive{margin-top:8px;display:flex;flex-direction:column;gap:6px}
.bx-hype{font-size:12.5px;font-weight:600;color:var(--gold)}
.bx-reacts{display:flex;gap:6px;flex-wrap:wrap}
.bx-reacts button{background:var(--card-bg);border:1px solid var(--line,rgba(255,255,255,.1));color:var(--white);border-radius:99px;padding:3px 9px;font-size:13px;cursor:pointer}
.bx-reacts button.on{border-color:var(--gold);background:rgba(245,200,66,.14)}
.bx-reacts small{font-size:11px;color:var(--muted);margin-left:2px;font-variant-numeric:tabular-nums}
.bx-chips{display:flex;gap:6px;flex-wrap:wrap}
.bx-chip{font-size:11px;font-weight:700;padding:3px 9px;border-radius:99px;background:var(--card-bg);border:1px solid var(--line,rgba(255,255,255,.1));color:var(--muted)}
.bx-chip.hot{color:var(--danger);border-color:rgba(224,92,92,.45)}
.bx-chip.gold{color:var(--gold);border-color:rgba(245,200,66,.45)}
#bxPanel{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:10px;margin-bottom:14px}
.bx-box{background:var(--deep);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:var(--r,12px);padding:12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.bx-box h4{margin:0;font-size:12px;letter-spacing:1.2px;text-transform:uppercase;color:var(--teal);display:flex;justify-content:space-between;gap:6px;align-items:center}
.bx-box h4 span{font-size:11px;letter-spacing:0;text-transform:none;color:var(--gold)}
.bx-box p{margin:0;font-size:12px;color:var(--muted)}
.bx-row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.bx-lt button{flex:1;min-width:38px;font-weight:800;font-size:16px;padding:7px 0;border-radius:9px;background:var(--card-bg);color:var(--white);border:1px solid var(--line,rgba(255,255,255,.12));cursor:pointer}
.bx-lt button.on{background:var(--gold);color:#1a1400;border-color:var(--gold)}
.bx-sk button{padding:4px 10px;border-radius:8px;background:var(--card-bg);color:var(--muted);border:1px solid var(--line,rgba(255,255,255,.12));cursor:pointer;font-size:12px}
.bx-sk button.on{color:var(--gold);border-color:var(--gold)}
.bx-box button:disabled{opacity:.45;cursor:not-allowed}
.bx-res{font-size:12px;padding:6px 8px;border-radius:8px;background:var(--card-bg)}
.bx-res.w{color:var(--success)}.bx-res.l{color:var(--danger)}
.bx-pu{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:6px}
.bx-pu button{display:flex;flex-direction:column;gap:2px;align-items:flex-start;text-align:left;padding:8px;border-radius:10px;background:var(--card-bg);border:1px solid var(--line,rgba(255,255,255,.12));color:var(--white);cursor:pointer;font-size:12px}
.bx-pu button b{font-size:13px}.bx-pu button small{color:var(--muted);font-size:10.5px;line-height:1.3}.bx-pu button i{font-style:normal;color:var(--gold);font-weight:700;font-size:11px}
.bx-pu button.on{border-color:var(--purple);box-shadow:0 0 0 1px var(--purple)}
.bx-sp{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:center;font-size:12px;padding:6px 0;border-top:1px dashed var(--line,rgba(255,255,255,.08))}
.bx-sp:first-of-type{border-top:0}
.bx-mini{display:grid;grid-template-columns:repeat(5,6px);gap:1px}
.bx-mini i{width:6px;height:6px;border-radius:1px;background:rgba(255,255,255,.1)}.bx-mini i.on{background:var(--teal)}
.bx-bar{display:grid;grid-template-columns:96px 1fr 28px;gap:6px;align-items:center;font-size:11.5px;color:var(--muted)}
.bx-bar .tr{height:8px;border-radius:99px;background:var(--card-bg);overflow:hidden}.bx-bar .tr i{display:block;height:100%;border-radius:99px}
.bx-bar b{color:var(--white);text-align:right;font-variant-numeric:tabular-nums}
.bx-big{font-size:22px;font-weight:800;color:var(--gold);font-variant-numeric:tabular-nums}
.bx-msg{grid-column:1/-1;font-size:12.5px;padding:8px 10px;border-radius:10px;background:rgba(63,191,174,.12);border:1px solid rgba(63,191,174,.35)}
.bx-msg.err{background:rgba(224,92,92,.12);border-color:rgba(224,92,92,.4)}
#bxPet{display:flex;gap:10px;align-items:center;margin:0 0 10px}
#bxPet .av{width:54px;height:54px;flex:none;border-radius:14px;background:var(--deep);display:grid;place-items:center;overflow:hidden;font-size:30px}
#bxPet .av img{width:100%;height:100%;object-fit:contain}
#bxPet .bub{background:var(--deep);border:1px solid var(--line,rgba(255,255,255,.08));border-radius:12px;padding:7px 10px;font-size:12.5px}
#bxPet.cheer .av{animation:bxBounce .6s ease 2}
@keyframes bxBounce{40%{transform:translateY(-7px)}}
.ccell.bx-missed{outline:2px solid var(--danger);outline-offset:-2px;animation:bxBlink 1s ease-in-out infinite}
@keyframes bxBlink{50%{outline-color:transparent}}
.ccell.bx-wild{background:var(--purple)!important;color:#1b0f33!important}
.bx-wildmode .ccell[data-cell]:not(.marked){outline:2px dashed var(--purple);outline-offset:-3px;cursor:crosshair}
@media (prefers-reduced-motion:reduce){.ccell.bx-missed,#bxPet.cheer .av{animation:none}}
.bx-pod{display:grid;grid-template-columns:1fr 70px 52px;gap:6px;align-items:center;font-size:12px}
.bx-pod.me b{color:var(--gold)}
.bx-pod .tr{height:8px;border-radius:99px;background:var(--card-bg);overflow:hidden}.bx-pod .tr i{display:block;height:100%;background:var(--teal)}
.bx-in{width:70px;margin:0}
`;
document.head.appendChild(css);

function mounts(){
  const tag = document.getElementById('playerTagline');
  if(tag && !document.getElementById('bxLive')){ const d = document.createElement('div'); d.id = 'bxLive'; tag.after(d); }
  const sec = document.getElementById('playerCardsSection');
  if(sec && !document.getElementById('bxPanel')){ const d = document.createElement('div'); d.id = 'bxPanel'; sec.before(d); }
  const wrap = document.getElementById('playerCardsWrap');
  if(wrap && !document.getElementById('bxPet')){ const d = document.createElement('div'); d.id = 'bxPet'; wrap.before(d); }
}
const box = (title, tag, body) => `<div class="bx-box"><h4>${title}${tag ? `<span>${tag}</span>` : ''}</h4>${body}</div>`;
const mini = idx => `<div class="bx-mini" aria-hidden="true">${Array.from({ length:25 }, (_, i) => `<i class="${idx.includes(i) ? 'on' : ''}"></i>`).join('')}</div>`;

function hypeLine(g, c, T, J){
  if(!live(g) || g.claimWin) return '';
  const n = nDrawn(g);
  if(!n) return g.pod ? '🏢 Client Pod Night! Mag-ready ang bawat pod — unang bola sa 12 MN PHT.' : '';
  if(c.tension.on && T.c1) return pick([`🔥 May ${T.c1} card na isang numero na lang… sino kaya? 👀`, `😱 ${T.c1} card${T.c1 === 1 ? '' : 's'} ang isang bola na lang ang layo!`]);
  if(g.pod && c.pod.on){ const s = podScores(g).filter(p => p.eligible); if(s.length) return `🏢 Nangunguna ang ${s[0].name} (${s[0].avg} pts per member). Mark lang nang mark!`; }
  if(c.jackpot.on && isBlackout(g.pattern) && n < J.cutoff && J.cutoff - n <= 10) return `💰 ${J.cutoff - n} bola na lang para sa ${J.pot} 🪙 jackpot!`;
  if(c.tension.on && T.c2) return `🌡️ ${T.c2} card${T.c2 === 1 ? '' : 's'} na ang 2 numbers away. Umiinit na!`;
  return '';
}

function renderLive(g, c, T, J){
  const el = document.getElementById('bxLive'); if(!el) return;
  if(!live(g)){ el.innerHTML = ''; return; }
  const p = me(), n = nDrawn(g), chips = [], hype = hypeLine(g, c, T, J);
  if(c.tension.on && n){ chips.push(T.c1 ? `<span class="bx-chip hot">🔥 ${T.c1} card${T.c1 === 1 ? '' : 's'} need 1</span>` : T.closest ? `<span class="bx-chip">Closest card needs ${T.closest}</span>` : ''); }
  if(c.jackpot.on) chips.push(`<span class="bx-chip gold">💰 Jackpot ${J.pot} 🪙${isBlackout(g.pattern) ? ` · by ball ${J.cutoff}` : ' · Blackout only'}</span>`);
  if(g.pod && c.pod.on) chips.push(`<span class="bx-chip gold">🏢 Pod Night${p && podOf(p.id) ? ` · ${esc(podOf(p.id))}` : ''}</span>`);
  let reacts = '';
  if(c.react.on && n && p){
    const k = String(n), counts = {}; REACTS.forEach(e => counts[e] = 0);
    playerIds(g).forEach(pid => { const v = read(g, pid, 'xr')[k]; if(v && counts[v] !== undefined) counts[v]++; });
    const mine = read(g, p.id, 'xr')[k];
    reacts = `<div class="bx-reacts">${REACTS.map(e => `<button type="button" class="${mine === e ? 'on' : ''}" onclick="bxReact('${e}')" aria-label="React ${e}">${e}<small>${counts[e]}</small></button>`).join('')}</div>`;
  }
  el.innerHTML = `${hype ? `<div class="bx-hype">${esc(hype)}</div>` : ''}${reacts}${chips.filter(Boolean).length ? `<div class="bx-chips">${chips.join('')}</div>` : ''}`;
}

function renderPanel(g, c, T, J){
  const el = document.getElementById('bxPanel'); if(!el) return;
  const p = me();
  if(!live(g) || !p){ el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = '';
  const n = nDrawn(g), lobby = !n, has = cardsOf(g, p.id).length > 0, paused = !!g.claimWin;
  const out = [];
  if(ui.msg && Date.now() - ui.msg.at < 12000) out.push(`<div class="bx-msg ${ui.msg.kind === 'err' ? 'err' : ''}">${esc(ui.msg.text)}</div>`);

  // 🔮 Hula
  if(c.hula.on && n < 75){
    const xh = read(g, p.id, 'xh'), paid = read(g, p.id, 'xpaid'), mineNow = xh[String(n)];
    const prevK = String(n - 1), prev = xh[prevK];
    let res = '<div class="bx-res">Hulaan ang letra ng susunod na bola.</div>';
    if(mineNow){ const [l, s, d] = mineNow.split('|'); res = `<div class="bx-res">🔒 Locked: <b>${esc(l)}</b> · ${s} 🪙 → panalo ${Number(s) * c.hula.mult * (d === 'd' ? 2 : 1)} 🪙${d === 'd' ? ' (Doble)' : ''}</div>`; }
    else if(prev && n){ const [l, s, d] = prev.split('|'); const b = g.drawnNumbers[n - 1]; const st = paid['h' + prevK];
      const win = b && b.letter === l;
      res = st === 'r' ? `<div class="bx-res">Late guess — lumabas na ang bola bago na-lock. Stake refunded.</div>`
        : `<div class="bx-res ${win ? 'w' : 'l'}">${win ? `🎯 Tama! ${esc(b.full)} — +${Number(s) * c.hula.mult * (d === 'd' ? 2 : 1)} 🪙${st ? '' : ' (payout on the way)'}` : `${b ? esc(b.full) : '—'} — sablay ang ${esc(l)} mo.`}</div>`; }
    const dis = !!mineNow || paused || ui.busy || !has;
    out.push(box('🔮 Hula ng Bola', `${c.hula.mult}× payout`, `
      <div class="bx-row bx-lt">${LET.map(l => `<button type="button" class="${ui.letter === l ? 'on' : ''}" ${dis ? 'disabled' : ''} onclick="bxHulaLetter('${l}')">${l}</button>`).join('')}</div>
      <div class="bx-row"><span style="font-size:11px;color:var(--muted)">Stake</span><span class="bx-row bx-sk">${Array.from({ length:c.hula.max }, (_, i) => i + 1).map(s => `<button type="button" class="${ui.stake === s ? 'on' : ''}" ${dis ? 'disabled' : ''} onclick="bxHulaStake(${s})">${s} 🪙</button>`).join('')}</span>
        <button type="button" class="btn btn-gold btn-sm" style="margin-left:auto" ${dis || !ui.letter ? 'disabled' : ''} onclick="bxHulaLock()">${ui.busy ? '…' : 'Lock'}</button></div>
      ${!has ? '<p>Kailangan mo ng card para makapaghula.</p>' : paused ? '<p>Paused habang may BINGO claim.</p>' : res}`));
  }

  // 🍀 Lucky Number
  if(c.lucky.on){
    const xl = read(g, p.id, 'xl'), paid = read(g, p.id, 'xpaid');
    let body;
    if(xl.n){
      const hit = (g.calledSet || []).includes(xl.n);
      body = `<div class="bx-big">${esc(xl.n.slice(0, 1))}-${esc(xl.n.slice(1))}${hit ? ' ✅' : ''}</div><p>${hit ? (paid.l === '1' ? `Lumabas! +${c.lucky.bonus} 🪙 paid.` : 'Lumabas! Payout on the way.') : `+${c.lucky.bonus} 🪙 kapag lumabas.`}</p>`;
    } else if(lobby){
      body = `<p>Pumili ng isang number (1–75) bago ang unang bola. +${c.lucky.bonus} 🪙 kapag lumabas. Libre!</p>
        <div class="bx-row"><input class="bx-in" id="bxLuckyIn" type="number" min="1" max="75" placeholder="1–75" value="${esc(ui.luckyDraft)}" oninput="window.bxLuckyDraft(this.value)"><button type="button" class="btn btn-gold btn-sm" ${ui.busy ? 'disabled' : ''} onclick="bxLuckyLock()">🍀 Lock in</button></div>`;
    } else body = '<p>Sarado na — sa lobby lang pumipili. Abangan sa susunod na game!</p>';
    out.push(box('🍀 Lucky Number', `+${c.lucky.bonus} 🪙`, body));
  }

  // ⚡ Power-ups
  if(c.pups.on && has && n < 75){
    const xu = read(g, p.id, 'xu');
    const wildReady = n >= c.pups.wildAfter;
    const btn = (k, ic, name, desc, cost, used, disabled, on) =>
      `<button type="button" class="${on ? 'on' : ''}" ${used || disabled || ui.busy ? 'disabled' : ''} onclick="bxPower('${k}')"><b>${ic} ${name}</b><small>${desc}</small><i>${used ? 'Used this game' : fzHas(k, g) ? '🧬 FREE' : cost + ' 🪙'}</i></button>`;
    out.push(box('⚡ Power-ups', 'one each per game', `<div class="bx-pu">
      ${btn('bantay', '🛡️', 'Bantay', 'Ipakita ang mga natawag na hindi mo pa na-mark.', c.pups.bantay, !!xu.bantay, false, false)}
      ${btn('wild', '⭐', 'Wild Daub', wildReady ? 'I-mark ang kahit anong isang number.' : `Unlocks at ball ${c.pups.wildAfter} (${c.pups.wildAfter - n} pa).`, c.pups.wild, !!xu.wild, !wildReady, ui.wild)}
      ${btn('doble', '✖️2', 'Doble', xu.doble === 'ready' ? 'Ready — susunod na Hula ay 2×!' : `Susunod na Hula mo ay ${c.hula.mult * 2}× ang bayad.`, c.pups.doble, !!xu.doble, !c.hula.on, xu.doble === 'ready')}
    </div>`));
  }

  // 🏅 Side prizes (Blackout games)
  if(sideOn(g, c)){
    const won = sysRead(g, 's'), xs = read(g, p.id, 'xs'), called = drawnSetUpTo(g, n);
    out.push(box('🏅 Side prizes', 'Blackout night', SIDE.map(pr => {
      const w = won[pr.key];
      let st;
      if(w){ const [pids, b] = w.split('|'); const ids = pids.split(','); st = ids.includes(p.id) ? `<b style="color:var(--success)">You won! +${c.side[pr.key]} 🪙</b>` : `<span style="color:var(--muted)">${esc(ids.map(nameOf).join(' & '))} · ball ${esc(b)}</span>`; }
      else if(xs[pr.key]) st = '<span style="color:var(--teal)">Claimed · checking…</span>';
      else { const ready = sideHit(g, p.id, pr, called) >= 0; st = `<button type="button" class="btn btn-gold btn-sm" ${!ready || ui.busy || paused ? 'disabled' : ''} onclick="bxSideClaim('${pr.key}')">${ready ? 'Claim!' : 'Open'}</button>`; }
      return `<div class="bx-sp">${mini(pr.mini)}<div><b>${pr.name}</b> · <span style="color:var(--gold)">${c.side[pr.key]} 🪙</span></div><div>${st}</div></div>`;
    }).join('') + '<p>Naka-mark AT natawag. Ang mag-claim sa parehong bola ay hati sa premyo.</p>'));
  }

  // 💰 Jackpot
  if(c.jackpot.on){
    const blk = isBlackout(g.pattern), left = J.cutoff - n;
    out.push(box('💰 Progressive Jackpot', blk ? (left >= 0 ? `${left} balls left` : 'cutoff passed') : 'Blackout only', `
      <div class="bx-big">${J.pot} 🪙</div>
      <p>${blk ? (left >= 0 ? `Mag-Blackout by ball ${J.cutoff} para sa buong pot.` : `Lagpas na sa ball ${J.cutoff} — magro-rollover ang pot at aabante ang cutoff.`) : `Para lang sa Blackout games. Lumalaki ng ${c.jackpot.share} 🪙 bawat card na nabili.`}</p>
      ${J.last ? `<p>Last won: ${J.last.pot} 🪙 by ${esc((J.last.names || []).join(' & '))}</p>` : ''}`));
  }

  // 🔥 Tension
  if(c.tension.on && n){
    const max = Math.max(3, T.c1, T.c2, T.c3), bar = (lbl, v, col) => `<div class="bx-bar"><span>${lbl}</span><div class="tr"><i style="width:${v / max * 100}%;background:${col}"></i></div><b>${v}</b></div>`;
    out.push(box('🔥 Tension meter', 'anonymous', `
      <div style="font-weight:700;font-size:13px;color:${T.c1 ? 'var(--danger)' : 'var(--white)'}">${T.c1 ? `${T.c1} card${T.c1 === 1 ? '' : 's'} need just 1 number!` : T.closest ? `Closest card needs ${T.closest} numbers.` : '—'}</div>
      ${bar('1 away', T.c1, 'var(--danger)')}${bar('2 away', T.c2, 'var(--gold)')}${bar('3 away', T.c3, 'var(--teal)')}
      <p>Para sa ${esc(g.pattern ? g.pattern.name : 'pattern')} · base sa natawag na bola, hindi sa marks · walang pangalan.</p>`));
  }

  // 🏢 Pod Night
  if(g.pod && c.pod.on){
    const sc = podScores(g), mine = podOf(p.id), top = Math.max(1, ...sc.map(s => s.avg));
    out.push(box('🏢 Client Pod Night', `${c.pod.pot} 🪙 team pot`, sc.map((s, i) => `<div class="bx-pod ${s.name === mine ? 'me' : ''}"><b>${i === 0 && s.eligible && s.avg ? '👑 ' : ''}${esc(s.name)}${s.name === mine ? ' (you)' : ''}</b><div class="tr"><i style="width:${s.avg / top * 100}%"></i></div><span style="text-align:right;color:var(--muted)">${s.avg} · ${s.playing}p</span></div>`).join('') +
      `<p>Average na tamang marks per member na naglaro (min ${c.pod.minMembers}). ${mine ? '' : 'Wala ka pang pod — sabihan si admin.'}</p>`));
  }
  el.innerHTML = out.join('');
}

window.bxLuckyDraft = v => { ui.luckyDraft = v; };

let petLast = '', petSay = '';
function renderPet(g, c){
  const el = document.getElementById('bxPet'), p = me(); if(!el) return;
  if(!c.pet.on || !live(g) || !p || !cardsOf(g, p.id).length){ el.innerHTML = ''; el.style.display = 'none'; return; }
  const pets = ((DB.pets || {})[p.id] || []).filter(x => x && x.status !== 'dead' && x.status !== 'egg');
  if(!pets.length){ el.innerHTML = ''; el.style.display = 'none'; return; }
  el.style.display = '';
  const pet = pets.slice().sort((a, b) => (Number(b.level) || 0) - (Number(a.level) || 0))[0];
  const sp = typeof petSpecies === 'function' ? petSpecies(pet.species) : ['pet', 'Pet', '🐾'];
  let img = esc(sp[2]);
  try { img = (typeof petIsAdult === 'function' && petIsAdult(pet) && typeof petAdultImg === 'function') ? petAdultImg(pet.species, sp[1]) : `<img src="${typeof petBabySrc === 'function' ? petBabySrc(pet.species) : ''}" alt="${esc(sp[1])}">`; } catch(e){}
  // How close am I? (my own marks vs the main pattern)
  let need = 99;
  cardsOf(g, p.id).forEach((card, ci) => {
    if(!card || !card.grid || !g.pattern) return;
    const mk = marksOf(g, p.id, ci); let k = 0;
    g.pattern.cells.forEach((on, i) => { if(on && card.grid[i] !== 'FREE' && !(mk[String(i)] || mk[i])) k++; });
    need = Math.min(need, k);
  });
  const sig = `${g.id}:${nDrawn(g)}:${need}`;
  if(sig !== petLast){
    petLast = sig;
    petSay = need === 0 ? 'BINGO NA YATA TAYO, BOSS! Pindutin mo na! 🎉' :
      need === 1 ? 'ISA NA LANG, BOSS!!! 😱 Bantayan natin ang bawat bola!' :
      need <= 3 ? `${need} na lang! Kaya natin 'to! 💪` :
      pick(['Mark mo na bago mo makalimutan! 🐾', 'Gising pa ako, boss! Ikaw ba? ☕', '*wags tail* Swertehin sana tayo ngayon!', 'Nandito lang ako, nagbabantay. 👀']);
    el.classList.remove('cheer'); void el.offsetWidth; el.classList.add('cheer');
  }
  el.innerHTML = `<div class="av">${img}</div><div class="bub"><b>${esc(pet.name || sp[1])}:</b> ${esc(petSay)}</div>`;
}

let lastSig = '';
function render(force){
  try {
    mounts();
    const g = DB.game, p = me(), c = cfg();
    const T = tension(g), J = jackpotState(g);
    const sig = JSON.stringify([g && g.id, nDrawn(g), g && g.ended, g && !!g.claimWin, p && p.id, p && g && g.playerMarks && g.playerMarks[p.id],
      g && g.playerMarks && g.playerMarks[BX], T, J.pot, J.cutoff, DB.bxCfg, DB.bxPods, ui.letter, ui.stake, ui.busy, ui.wild, ui.msg && ui.msg.at,
      g && g.pod && podScores(g).map(s => s.avg), g && c.react.on && playerIds(g).map(pid => read(g, pid, 'xr')[String(nDrawn(g))])]);
    if(!force && sig === lastSig) return;
    const a = document.activeElement;
    if(!force && a && a.id === 'bxLuckyIn') return; // don't wipe what they're typing
    lastSig = sig;
    renderLive(g, c, T, J);
    renderPanel(g, c, T, J);
    renderPet(g, c);
    decorateCards();
  } catch(e){ console.warn('[bingo-extras] render', e); }
}
if(typeof window.refreshPlayerScreen === 'function'){
  const _rp = window.refreshPlayerScreen;
  window.refreshPlayerScreen = async function(){ const r = await _rp.apply(this, arguments); try { render(true); } catch(e){} return r; };
}

// ════════════════════════════════════════════════════════════
//  ADMIN — BINGO → ⚙️ Settings  (+ a status strip in 🎱 Game Control)
// ════════════════════════════════════════════════════════════
let draft = null, podDraft = null, saveMsg = '', saveOk = true, saving = false;
const sw = (id, on) => `<label class="bau-sw"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} onchange="bxSet()"><span></span></label>`;
const num = (id, v, w) => `<input type="number" id="${id}" value="${v}" min="0" style="width:${w || 64}px" onchange="bxSet()">`;
function renderSettings(){
  const tab = document.getElementById('tab-settings'); if(!tab) return;
  let el = document.getElementById('bxSettings');
  if(!el){ el = document.createElement('div'); el.id = 'bxSettings'; const after = document.getElementById('bauSettings') || tab.querySelector('.sub-row'); if(after) after.after(el); else tab.prepend(el); }
  if(!draft) draft = cfg();
  if(!podDraft) podDraft = clone(DB.bxPods || {});
  const c = draft, J = jackpotState(DB.game);
  const nx = typeof window.bauNextStart === 'function' ? window.bauNextStart() : null;
  const players = (DB.players || []).filter(p => p.active !== false).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const counts = {}; c.pod.names.forEach(n => counts[n] = 0); Object.values(podDraft).forEach(v => { if(counts[v] !== undefined) counts[v]++; });
  el.innerHTML = `
  <div class="panel">
    <div class="panel-title">🎉 BINGO Night Extras</div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 8px">Stakes and power-ups go to the admin token pool; payouts come from it. Payouts run in the tab that draws the ball.</div>
    <div class="bau-row"><label>🔮 Hula ng Bola<small>Max stake · payout multiplier</small></label><span>${num('bxHmax', c.hula.max, 52)} 🪙 · ${num('bxHmult', c.hula.mult, 52)}× ${sw('bxHon', c.hula.on)}</span></div>
    <div class="bau-row"><label>🍀 Lucky Number<small>Picked in the lobby · bonus when drawn</small></label><span>${num('bxLb', c.lucky.bonus)} 🪙 ${sw('bxLon', c.lucky.on)}</span></div>
    <div class="bau-row"><label>🏅 Side prizes<small>Blackout games · Line · 4 Corners · X</small></label><span>${num('bxS1', c.side.line, 52)} ${num('bxS2', c.side.corners, 52)} ${num('bxS3', c.side.x, 52)} ${sw('bxSon', c.side.on)}</span></div>
    <div class="bau-row"><label>💰 Jackpot<small>Start pot · per card sold · base cutoff ball</small></label><span>${num('bxJs', c.jackpot.seed)} ${num('bxJp', c.jackpot.share, 48)} ${num('bxJc', c.jackpot.cutoff, 52)} ${sw('bxJon', c.jackpot.on)}</span></div>
    <div class="bau-row"><label>Jackpot right now<small>Rolls over when nobody hits Blackout by the cutoff (cutoff +1)</small></label><span><b style="color:var(--gold)">${J.pot} 🪙</b> · ball ${J.cutoff} <button type="button" class="btn btn-outline btn-sm" onclick="bxJackpotReset()">Reset</button></span></div>
    <div class="bau-row"><label>⚡ Power-ups<small>Bantay · Wild Daub · Doble · Wild unlock ball</small></label><span>${num('bxPb', c.pups.bantay, 48)} ${num('bxPw', c.pups.wild, 48)} ${num('bxPd', c.pups.doble, 48)} ${num('bxPa', c.pups.wildAfter, 48)} ${sw('bxPon', c.pups.on)}</span></div>
    <div class="bau-row"><label>🔥 Tension meter<small>Anonymous Slack alerts when cards get 1–2 away</small></label><span>Slack ${sw('bxTs', c.tension.slack)} Meter ${sw('bxTon', c.tension.on)}</span></div>
    <div class="bau-row"><label>😂 Reactions + 🐾 Pet cheers</label><span>${sw('bxRon', c.react.on)} ${sw('bxPeton', c.pet.on)}</span></div>
  </div>
  <div class="panel">
    <div class="panel-title" style="display:flex;justify-content:space-between;align-items:center">🏢 Client Pod Night ${sw('bxPodOn', c.pod.on)}</div>
    <div style="font-size:12px;color:var(--muted);margin:-4px 0 8px">Every ${DOW[c.pod.dow]} shift. The game auto-starts even if ⏰ Auto Start is off for other days, using its pacing, pattern and prize.</div>
    <div class="bau-row"><label>Shift day<small>US date of the shift</small></label><select id="bxPodDow" onchange="bxSet()">${DOW.map((d, i) => `<option value="${i}" ${c.pod.dow === i ? 'selected' : ''}>${d}</option>`).join('')}</select></div>
    <div class="bau-row"><label>First ball (PHT)<small>12:00 AM = midnight after the shift starts</small></label><input type="time" id="bxPodStart" value="${esc(c.pod.startTime)}" onchange="bxSet()"></div>
    <div class="bau-row"><label>Lobby + Slack announcement<small>Minutes before the first ball (120 = 10 PM)</small></label><span>${num('bxPodLobby', c.pod.lobbyMin)} min</span></div>
    <div class="bau-row"><label>Team pot · min players per pod</label><span>${num('bxPodPot', c.pod.pot)} 🪙 · ${num('bxPodMin', c.pod.minMembers, 48)}</span></div>
    <div class="bau-row"><label>Pod names<small>Comma-separated</small></label><input type="text" id="bxPodNames" value="${esc(c.pod.names.join(', '))}" style="width:240px" onchange="bxSet()"></div>
    ${c.pod.on && nx ? `<div class="bau-status">📅 Next ${nx.pod ? '<b>Pod Night</b>' : 'auto game'}: lobby ${fmtDT(nx.lobbyAt)} · first ball ${fmtT(nx.ts)} PHT</div>` : ''}
    <div style="font-size:12px;font-weight:700;margin:12px 0 6px">Assign players (${c.pod.names.map(n => `${esc(n)} ${counts[n]}`).join(' · ')})</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:6px">
      ${players.map(p => `<label style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;margin:0;text-transform:none;letter-spacing:0;color:var(--white)">${esc(p.name)}
        <select data-bxpod="${esc(p.id)}" onchange="bxPodPick(this)" style="margin:0;width:120px"><option value="">— none —</option>${c.pod.names.map(n => `<option ${podDraft[p.id] === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`).join('')}
    </div>
    ${live(DB.game) && !DB.game.pod ? `<div style="margin-top:10px"><button type="button" class="btn btn-outline btn-sm" onclick="bxMakePod()">🏢 Make tonight's live game a Pod Night</button></div>` : ''}
  </div>
  <div class="flex-row" style="gap:8px;flex-wrap:wrap;margin:-4px 0 16px">
    <button class="btn btn-gold btn-sm" ${saving ? 'disabled' : ''} onclick="bxSave()">${saving ? 'Saving…' : '💾 Save extras + pods'}</button>
    ${saveMsg ? `<span style="font-size:12px;color:${saveOk ? 'var(--success)' : 'var(--danger)'}">${saveMsg}</span>` : ''}
  </div>`;
}
const v = id => (document.getElementById(id) || {}).value;
const ck = id => !!(document.getElementById(id) || {}).checked;
const int = (id, d, lo, hi) => { const x = parseInt(v(id), 10); return Math.max(lo, Math.min(hi, Number.isFinite(x) ? x : d)); };
window.bxSet = () => {
  if(!draft) return; const c = draft;
  c.hula = { on:ck('bxHon'), max:int('bxHmax', 3, 1, 10), mult:int('bxHmult', 3, 2, 10) };
  c.lucky = { on:ck('bxLon'), bonus:int('bxLb', 5, 0, 500) };
  c.side = { on:ck('bxSon'), line:int('bxS1', 20, 0, 1000), corners:int('bxS2', 20, 0, 1000), x:int('bxS3', 40, 0, 1000) };
  c.jackpot = { on:ck('bxJon'), seed:int('bxJs', 100, 0, 100000), share:int('bxJp', 2, 0, 100), cutoff:int('bxJc', 50, 24, 75) };
  c.pups = { on:ck('bxPon'), bantay:int('bxPb', 3, 0, 500), wild:int('bxPw', 10, 0, 500), doble:int('bxPd', 5, 0, 500), wildAfter:int('bxPa', 40, 1, 74) };
  c.tension = { on:ck('bxTon'), slack:ck('bxTs') };
  c.react = { on:ck('bxRon') }; c.pet = { on:ck('bxPeton') };
  const names = String(v('bxPodNames') || '').split(',').map(s => s.trim().slice(0, 24)).filter(Boolean).slice(0, 12);
  c.pod = { on:ck('bxPodOn'), dow:int('bxPodDow', 4, 0, 6), startTime:v('bxPodStart') || '00:00', lobbyMin:int('bxPodLobby', 120, 0, 240),
            pot:int('bxPodPot', 150, 0, 100000), minMembers:int('bxPodMin', 2, 1, 20), names:names.length ? names : DEF.pod.names.slice() };
  saveMsg = 'Unsaved changes'; saveOk = false; renderSettings();
};
window.bxPodPick = sel => { if(!podDraft) podDraft = {}; if(sel.value) podDraft[sel.dataset.bxpod] = sel.value; else delete podDraft[sel.dataset.bxpod]; saveMsg = 'Unsaved changes'; saveOk = false; };
async function persist(apply, check, okMsg){
  saving = true; renderSettings();
  let ok = false;
  for(let i = 0; i < 3 && !ok; i++){ apply(); await saveDB(); await sleep(1500); await loadDB(); ok = check(); }
  saving = false; saveOk = ok; draft = null; podDraft = null;
  saveMsg = ok ? okMsg : '⚠ Not saved — another tab overwrote it. Try again.';
  if(ok) alog('🎉 BINGO extras saved.', 'ok');
  renderSettings(); render(true);
}
window.bxSave = () => {
  bxSet();
  const next = clone(draft), pods = clone(podDraft || {}), stamp = Date.now();
  next.updatedAt = stamp;
  Object.keys(pods).forEach(pid => { if(!next.pod.names.includes(pods[pid])) delete pods[pid]; });
  return persist(() => { DB.bxCfg = clone(next); DB.bxPods = clone(pods); },
    () => !!(DB.bxCfg && DB.bxCfg.updatedAt === stamp), '✅ Saved. Every open portal tab picks this up within a minute.');
};
window.bxJackpotReset = () => {
  if(!confirm('Reset the jackpot to the start pot and base cutoff?')) return;
  const c = cfg().jackpot, stamp = Date.now();
  return persist(() => { DB.bxJackpot = { carry:c.seed, cutoff:c.cutoff, gid:(DB.bxJackpot || {}).gid || null, resetAt:stamp }; },
    () => !!(DB.bxJackpot && DB.bxJackpot.resetAt === stamp), '💰 Jackpot reset.');
};
window.bxMakePod = async () => {
  if(!live(DB.game) || !confirm('Make the live game a Client Pod Night? The team pot is paid when it ends.')) return;
  for(let i = 0; i < 3; i++){ DB.game.pod = true; await saveDB(); await sleep(1200); await loadDB(); if(DB.game && DB.game.pod) break; }
  if(DB.game && DB.game.pod){ slack(window.bxPodSlack(DB.game)); saveMsg = '🏢 Pod Night on for this game.'; saveOk = true; }
  renderSettings(); render(true);
};

function renderAdminStrip(){
  const tab = document.getElementById('tab-game'); if(!tab) return;
  let el = document.getElementById('bxAdminStrip');
  if(!el){ el = document.createElement('div'); el.id = 'bxAdminStrip'; const q = document.getElementById('bauQueue') || tab.querySelector('.sub-row'); if(q) q.after(el); else tab.prepend(el); }
  const g = DB.game, c = cfg();
  if(!live(g)){ el.innerHTML = ''; return; }
  const J = jackpotState(g), won = sysRead(g, 's'), fails = Object.entries(sysRead(g, 'f'));
  const bits = [];
  if(c.jackpot.on) bits.push(`💰 Jackpot ${J.pot} 🪙${isBlackout(g.pattern) ? ` · by ball ${J.cutoff}` : ' (Blackout only)'}`);
  if(sideOn(g, c)) bits.push(`🏅 ${SIDE.map(s => `${s.name}: ${won[s.key] ? esc(won[s.key].split('|')[0].split(',').map(nameOf).join(' & ')) : 'open'}`).join(' · ')}`);
  if(g.pod) bits.push('🏢 Pod Night');
  const T = tension(g); if(c.tension.on) bits.push(`🔥 ${T.c1} card(s) 1 away · ${T.c2} 2 away`);
  el.innerHTML = `<div class="bau-status" style="margin:0 0 12px">🎉 ${bits.join('<br>')}${fails.length ? `<div style="color:var(--danger);margin-top:6px">⚠️ Award manually: ${fails.map(([k, a]) => `${esc(nameOf(k.split(':')[1]))} ${esc(a)} 🪙 (${esc(k.split(':')[0])})`).join(', ')}</div>` : ''}</div>`;
}

// ── Wire up ───────────────────────────────────────────────────────────────
if(typeof window.switchAdminTab === 'function'){
  const _sw = window.switchAdminTab;
  window.switchAdminTab = function(name){ const r = _sw.apply(this, arguments); if(name === 'settings'){ draft = null; podDraft = null; saveMsg = ''; renderSettings(); } if(name === 'game') renderAdminStrip(); return r; };
}
if(typeof window.gpRefresh === 'function'){
  const _gr = window.gpRefresh;
  window.gpRefresh = function(){ const r = _gr.apply(this, arguments); try { render(false); } catch(e){} return r; };
}
renderSettings();
setInterval(() => { render(false); if(document.getElementById('tab-game')) try { renderAdminStrip(); } catch(e){} }, 1500);
setInterval(() => { const a = document.activeElement; if(!(a && a.closest && a.closest('#bxSettings')) && !saving && saveOk !== false){ draft = null; podDraft = null; renderSettings(); } }, 60000);
render(true);
})();
