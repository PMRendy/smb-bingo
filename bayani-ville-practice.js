// SMB Bayani Ville: practice engine for the admin's player preview.
// Same rules as the server, but runs only in this browser tab. Nothing is saved or sent.
// Built from bayani-ville-backend.ts. Rebuild it when the backend rules change.
window.VilleEngine = (() => {
// SMB Bayani Ville: complete backend. Deploy as Supabase edge function "bayani-ville" (JWT check off).
// Needs bayani-ville.sql. Uses the built-in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY only.
// Player sign-in = the Fusion PIN session, checked through bingo-games. Admin PIN = checked through bingo-park.
// No cron: weather, pests, weekly prizes and month-end run on the first request after they are due.

class Oops extends Error {}
const no = m => { throw new Oops(m); };
const CROPS = { palay:{ g:2, s:8, b:11 }, mais:{ g:3, s:10, b:13 }, kamatis:{ g:1, s:5, b:12 } };
const BASE = { palay:11, mais:13, kamatis:12, itlog:5 }, ITEMS = Object.keys(BASE);
const SHOP = { fert:25, crow:40, net:120, kal:150 };
const NEWS = [{}, { palay:1.25 }, { mais:1.25 }, { itlog:.8 }, { kamatis:.75 }, { itlog:1.3 }, { palay:.8 }];
const TASKS = ['mais', 'visits', 'trades', 'give', 'puzzles', 'pests'];
const START_COINS = 60, LOTS = 32, SIGNS = 4, MOVES = 5;
// Houses are paid in building materials [wood, stone, tiles], never in BG, so building cannot change anyone's share of the pot.
const COST = { design:[[0, 0, 0], [12, 4, 6], [30, 24, 24], [20, 12, 14], [40, 20, 30], [70, 50, 70]], size:[[0, 0, 0], [10, 5, 8], [30, 20, 25], [70, 45, 60]], land:[[0, 0, 0], [15, 10, 10], [40, 30, 35]],
  extra:{ porch:[8, 2, 4], garden:[4, 2, 4], hedge:[6, 4, 2], duyan:[6, 0, 3], pond:[4, 12, 8], gazebo:[20, 8, 16], lights:[6, 4, 10], fountain:[6, 24, 16] }, fits:[1, 2, 3], spaces:[2, 5, 8] };
const HNAME = ['bahay kubo', 'stilt house', 'bahay na bato', 'bungalow', 'rest house', 'Bayani villa'], COLORS = 6, MAT = ['wood', 'stone', 'tiles'];
const newHome = () => ({ d:0, own:[0], z:0, zm:0, l:0, r:0, w:0, xo:[], x:[] });
const DEF = { on:false, beta:'', start:'2027-02-01', end:'2027-12-13', joinUntil:'2027-08-31', pestStart:'2027-04-01', base:15000, per:1000, cap:3000, prize:100,
  targets:[1500, 1500, 10000, 1500, 2500], slack:true, exclude:'',
  holidays:[{ d:'2026-12-25', label:'Christmas Day' }, { d:'2027-01-01', label:"New Year's Day" }, { d:'2027-11-25', label:'Thanksgiving' }, { d:'2027-11-26', label:'Black Friday' }] };

// ---------- dates (a shift belongs to its US Eastern date)
const etDate = t => new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit' }).format(t);
const add = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = d => new Date(d + 'T12:00:00Z').getUTCDay();
const off = (d, s) => [0, 6].includes(dow(d)) || s.holidays.some(h => h.d === d);
const back = (d, s) => { while (off(d, s)) d = add(d, -1); return d; };
const nextShift = (d, s) => { do d = add(d, 1); while (off(d, s)); return d; };
const between = (a, b, s) => { const o = []; for (let d = add(a, 1); d <= b && o.length < 400; d = add(d, 1)) if (!off(d, s)) o.push(d); return o; };
const monday = d => add(d, -((dow(d) + 6) % 7));
const nextMonth = m => { const [y, k] = m.split('-').map(Number); return k === 12 ? `${y + 1}-01` : `${y}-${String(k + 1).padStart(2, '0')}`; };
const hash = (...a) => { let h = 2166136261; for (const c of a.join('|')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const weather = (w, d) => { const r = hash(w.seed, 'wx', d); return r < .12 ? 2 : r < .4 ? 1 : 0; };
const int = (v, a, b) => { v = Number(v); if (!Number.isInteger(v) || v < a || v > b) no(`Use a whole number from ${a} to ${b}.`); return v; };

// ---------- puzzles: built on the server, answer never sent before they try
function puzzle(w, pid, d) {
  const r = k => hash(w.seed, pid, d, k), n = (k, a, b) => a + Math.floor(r(k) * (b - a + 1)), t = n('t', 0, 6); let q, a, bad;
  const hr = h => { h = (h + 48) % 24; return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`; };
  if (t === 0) { const h = n('h', 9, 16); q = `A client is at ${hr(h)} EST (winter). What time is it in Manila?`; a = hr(h + 13); bad = [hr(h + 12), hr(h + 11)]; }
  else if (t === 1) { const u = n('u', 8, 22), h = n('h', 2, 4), g = h + n('g', 1, 3); q = `You handle ${u * h} calls in ${h} hours. How many in ${g} hours at the same pace?`; a = u * g; bad = [u * g + u, u * g - 5]; }
  else if (t === 2) { const s = n('s', 2, 9), m = n('m', 2, 3), p = n('p', 1, 4); let x = [s]; while (x.length < 5) x.push(x.at(-1) * m + p); q = `Which comes next: ${x.slice(0, 4).join(', ')}?`; a = x[4]; bad = [x[4] + m, x[4] - p - 1]; }
  else if (t === 3) { const o = n('o', 6, 24) * 20, k = [10, 20, 25][n('k', 0, 2)]; q = `An invoice is $${o * (100 - k) / 100} after a ${k}% discount. What was the original price?`; a = '$' + o; bad = ['$' + Math.round(o * (100 - k) / 100 * (100 + k) / 100), '$' + (o + 20)]; }
  else if (t === 4) { const s = n('s', 5, 25), l = n('l', 7, 11) * 5, g = n('g', 2, 5) * 5; q = `One meeting runs 10:${String(s).padStart(2, '0')} for ${l + g} minutes. Another starts ${l} minutes after the first one begins. How long do they overlap?`; a = g + ' minutes'; bad = [g + 5 + ' minutes', l + ' minutes']; }
  else if (t === 5) { const c = n('c', 3, 6), e = n('e', 4, 9) * 10; q = `${c} agents each clear ${e} emails per shift. The inbox has ${c * e * 3 + e} emails. How many full shifts until it is empty?`; a = 4; bad = [3, 5]; }
  else { const b = n('b', 40, 90) * 10, m = n('m', 5, 9); q = `You reached ${b * m / 10} of your ${b} target. What percent is that?`; a = m * 10 + '%'; bad = [m * 10 - 5 + '%', m * 10 + 5 + '%']; }
  const all = [a, ...bad].map(String), k = n('ord', 0, 2), o = [all[(3 - k) % 3], all[(4 - k) % 3], all[(5 - k) % 3]]; return { q, o, a:o.indexOf(all[0]) };
}

// ---------- shared maths
const zero = () => ({ palay:0, mais:0, kamatis:0, itlog:0 });
const live = P => P.filter(p => p.status === 'active'), holds = P => P.filter(p => p.status !== 'left');
const pot = (w, s) => s.base + s.per * w.done.filter(Boolean).length;
const total = P => holds(P).reduce((a, p) => a + p.bg, 0);
function payout(P, money, cap) { let open = holds(P).filter(p => p.bg > 0), left = money; const out = {};
  while (open.length) { const t = open.reduce((a, p) => a + p.bg, 0), r = left / t, hit = open.filter(p => p.bg * r > cap); if (!hit.length) { open.forEach(p => out[p.id] = p.bg * r); break; } hit.forEach(p => { out[p.id] = cap; left -= cap; }); open = open.filter(p => !hit.includes(p)); }
  const ids = Object.keys(out), fl = ids.map(i => Math.floor(out[i] + 1e-9)); let rest = Math.round(ids.reduce((a, i) => a + out[i], 0)) - fl.reduce((a, x) => a + x, 0);
  ids.map((i, k) => [out[i] - fl[k], k]).sort((a, b) => b[0] - a[0]).forEach(([, k]) => { if (rest > 0 && fl[k] < cap) { fl[k]++; rest--; } }); return Object.fromEntries(ids.map((i, k) => [i, fl[k]])); }
const prices = (w, P) => { const c = { palay:0, mais:0, kamatis:0 }; let n = 0; live(P).forEach(p => p.tiles.forEach(t => { if (t) { c[t.k]++; n++; } }));
  return Object.fromEntries(ITEMS.map(k => { const sup = k === 'itlog' || n < 6 ? 1 : Math.max(.6, Math.min(1.4, 1.4 - c[k] / n * 1.2)); return [k, Math.max(1, Math.round(BASE[k] * sup * (NEWS[w.week.news][k] || 1) * (w.fair ? 1.1 : 1)))]; })); };
const cond = (p, today, s) => Math.max(40, p.cond - Math.max(0, between(p.last < s.start ? add(s.start, -1) : p.last, today, s).length - 3) * 8);
const note = (w, t) => { w.feed.unshift(t); w.feed = w.feed.slice(0, 12); };

function closeMonth(w, P, s, say) {
  const A = live(P), val = p => p.coins + ITEMS.reduce((a, k) => a + p.stock[k] * BASE[k], 0) - START_COINS, on = A.filter(p => p.plays > 0), avg = on.length ? on.reduce((a, p) => a + Math.max(0, val(p)), 0) / on.length : 0;
  const order = on.map(p => [val(p), p]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]);
  for (const p of A) { const fresh = p.joined.slice(0, 7) === w.month; let r = !p.plays ? -.4 : avg > 0 ? Math.max(-.4, Math.min(.6, (val(p) / avg - 1) * .6 + .1)) : 0; if (fresh) r = Math.max(0, r);
    const v = p.bg * (1 + p.stake / 100 * r), tax = Math.round(v * .02); p.bg = Math.round(v) - tax; w.tr += tax; p.hist.push({ m:w.month, r:Math.round(r * 100), bg:p.bg }); }
  const won = []; order.slice(0, 3).forEach(([, p], i) => { const b = [100, 60, 30][i]; if (w.tr >= b) { w.tr -= b; p.bg += b; p.hist.at(-1).bg = p.bg; p.trophies++; won.push(`${i + 1}. ${p.name} (+${b} BG)`); } });
  for (const p of A) { p.coins = START_COINS; p.stock = zero(); p.tiles = Array(12).fill(null); p.plays = 0; p.note = 'A new month started. Farms were reset, and your BG result is in the bank.'; }
  w.offers = []; w.rates.push(total(P) ? pot(w, s) / total(P) : 0); note(w, `${w.month} closed. ${won[0] ? 'Top farm: ' + won[0] : ''}`); say(`🌾 *Bayani Ville: ${w.month} harvest results*\n${won.join('\n') || 'No winners this round.'}\nRate: ₱${w.rates.at(-1).toFixed(3)} per BG. Year-end pot: ₱${pot(w, s).toLocaleString()}.`);
}
function closeWeek(w, P, s, say) { const t = w.week.task, r = live(P).filter(p => p.wk.k === w.week.k && p.wk.n > 0).sort((a, b) => b.wk.n - a.wk.n || a.wk.t - b.wk.t)[0]; if (r && w.tr >= s.prize) { w.tr -= s.prize; r.bg += s.prize; w.lastWin = { name:r.name, n:r.wk.n, task:t, bg:s.prize }; note(w, `${r.name} won the weekly task: +${s.prize} BG`); say(`🏆 ${r.name} won the Bayani Ville weekly task and gets *${s.prize} BG*!`); } }
function finalize(w, P, s) { const m = pot(w, s), o = payout(P, m, s.cap); w.final = { pot:m, rate:total(P) ? m / total(P) : 0, rows:holds(P).sort((a, b) => b.bg - a.bg).map(p => ({ id:p.id, name:p.name, bg:p.bg, php:o[p.id] || 0, paid:false })) }; }

function tick(w, P, s, now, say) {
  const real = etDate(now), today = back(real, s); if (w.final) return { phase:'done', today };
  if (real < s.start) return { phase:'pre', today };
  const last = real > s.end, eff = last ? back(s.end, s) : today; if (eff < s.start) return { phase:'pre', today };
  if (!w.month) { w.month = s.start.slice(0, 7); w.rates = [total(P) ? pot(w, s) / total(P) : 0]; }
  const wk = monday(eff);
  if (w.week.k !== wk || last) { if (w.week.k) closeWeek(w, P, s, say); if (!last) { const pool = eff >= s.pestStart ? 6 : 5; let t = Math.floor(hash(w.seed, 'task', wk) * pool); if (t === w.week.task) t = (t + 1) % pool; w.week = { k:wk, task:t, news:Math.floor(hash(w.seed, 'news', wk) * NEWS.length) }; } }
  while (w.month < eff.slice(0, 7)) { closeMonth(w, P, s, say); w.month = nextMonth(w.month); }
  if (last) { closeMonth(w, P, s, say); finalize(w, P, s); say(`🎉 *Bayani Ville season is over!* The ₱${w.final.pot.toLocaleString()} pot is locked. Sir Rendy will review the results before payout.`); return { phase:'done', today }; }
  if (w.day !== today && real === today) { w.day = today; const top = holds(P).slice().sort((a, b) => b.bg - a.bg).slice(0, 3).map((p, i) => `${i + 1}. ${p.name}, ${p.bg.toLocaleString()} BG`).join('\n'); if (P.length) say(`☀️ *Bayani Ville today:* ${['clear skies', 'rain, palay grows twice as fast', 'typhoon, protect your kamatis'][weather(w, today)]}\n${top}\nYear-end pot: ₱${pot(w, s).toLocaleString()}`); }
  return { phase:'on', today };
}
function advance(p, w, s, today) {
  if (p.d >= today) return; const from = p.d < add(w.month + '-01', -1) ? add(w.month + '-01', -1) : p.d, msg = []; let lost = 0, eggs = 0;
  for (const d of between(from, today, s)) { const x = weather(w, d); if (eggs < 10) { p.stock.itlog += 2; eggs += 2; }
    p.tiles = p.tiles.map(t => { if (!t) return t; if (x === 2 && t.k === 'kamatis' && !p.own.net) { lost++; return null; } if (!t.p) t.a += x === 1 && t.k === 'palay' ? 2 : 1; return t; });
    if (d >= s.pestStart && hash(w.seed, p.id, d, 'pest') < .12) { const c = p.tiles.map((t, i) => t && !t.p ? i : -1).filter(i => i >= 0); if (c.length) { if (p.own.crow) { p.own.crow = 0; msg.push('Pests came, but your scarecrow chased them off.'); } else { p.tiles[c[Math.floor(hash(w.seed, p.id, d, 'at') * c.length)]].p = 1; msg.push('Pests hit one of your plots. Tap it to clear them.'); } } } }
  if (lost) msg.unshift(`The typhoon took ${lost} kamatis ${lost > 1 ? 'plots' : 'plot'}.`); if (eggs) msg.push(`Your hens laid ${eggs} itlog.`);
  p.d = today; p.mv = MOVES; p.z = 0; p.help = {}; p.wet = 0; p.fed = 0; if (msg.length) p.note = msg.join(' ');
}

// ---------- one request
function run(docs, body, now, who) {
  const s = { ...DEF, ...(docs.settings || {}) }, w = docs.world || (docs.world = { seed:crypto.randomUUID(), month:'', week:{ k:'', task:0, news:0 }, day:'', tr:5000, count:[0, 0, 0, 0, 0], done:[0, 0, 0, 0, 0], offers:[], ann:'Welcome to SMB Bayani Ville! Claim your lot and get ready for the season.', open:1, fair:0, feed:[], rates:[], final:null });
  const posts = [], say = t => { if (s.slack) posts.push(t); }, P = Object.keys(docs).filter(k => k.startsWith('p:')).map(k => docs[k]), { phase, today } = tick(w, P, s, now, say);
  const bump = (i, n) => { if (w.done[i]) return; w.count[i] = Math.min(s.targets[i], w.count[i] + n); if (w.count[i] >= s.targets[i]) { w.done[i] = 1; const g = ['Bayani Bridge', 'Storm Wall', 'Palay Stockpile', 'Continent Windmill', 'Festival Grounds'][i]; note(w, `Team goal done: ${g}. The pot grew by ₱${s.per.toLocaleString()}.`); say(`🎯 Team goal done: *${g}*! The year-end pot is now *₱${pot(w, s).toLocaleString()}*.`); } };
  const task = (p, t, n = 1) => { if (phase !== 'on' || w.week.task !== t) return; if (p.wk.k !== w.week.k) p.wk = { k:w.week.k, n:0, t:0, with:[] }; p.wk.n += n; p.wk.t = now; };

  if (who.admin) { const a = body.adminAction, v = body.payload || {}, out = {}, pl = id => docs['p:' + id] || no('Player not found.');
    if (a === 'save') { const n = { ...s }; for (const k of ['base', 'per', 'cap', 'prize']) if (k in v) n[k] = int(v[k], k === 'cap' ? 1 : 0, 1e6); for (const k of ['start', 'end', 'joinUntil', 'pestStart']) if (k in v) { if (!/^\d{4}-\d\d-\d\d$/.test(v[k]) || isNaN(new Date(v[k]))) no('Check the dates.'); n[k] = v[k]; }
      if (n.start >= n.end) no('The season must end after it starts.'); if (w.month && n.start !== s.start) no('The season already started. Use Reset season to change the start date.');
      for (const k of ['on', 'slack']) if (k in v) n[k] = !!v[k]; for (const k of ['beta', 'exclude']) if (k in v) n[k] = String(v[k]).slice(0, 500); if (v.targets) n.targets = [0, 1, 2, 3, 4].map(i => int(v.targets[i], 1, 1e6)); if (Array.isArray(v.holidays)) n.holidays = v.holidays.filter(h => /^\d{4}-\d\d-\d\d$/.test(h && h.d)).slice(0, 60).map(h => ({ d:h.d, label:String(h.label || '').slice(0, 40) })); docs.settings = n; Object.assign(s, n); }
    else if (a === 'announce') { const t = String(v.text || '').trim().slice(0, 240); if (!t) no('Write an announcement first.'); w.ann = t; say(`📣 *From Sir Rendy:* ${t}`); }
    else if (a === 'trading') w.open = v.on ? 1 : 0; else if (a === 'fair') { w.fair = v.on ? 1 : 0; if (v.on) say('🎪 It is *market day* in Bayani Ville! Everything sells for 10% more.'); }
    else if (a === 'player') { const p = pl(v.id); if ('status' in v) { if (!['active', 'left', 'kept'].includes(v.status)) no('Unknown status.'); if (w.final && w.final.rows.some(r => r.paid)) no('A payout is already marked paid, so the list is locked.'); p.status = v.status; if (v.status !== 'active') w.offers = w.offers.filter(o => o.pid !== p.id); if (w.final) finalize(w, P, s); }
      if ('bday' in v) { if (v.bday && !/^\d\d-\d\d$/.test(v.bday)) no('Birthday must be MM-DD.'); p.bday = v.bday || ''; } if ('hire' in v) { if (v.hire && !/^\d{4}-\d\d-\d\d$/.test(v.hire)) no('Hire date must be YYYY-MM-DD.'); p.hire = v.hire || ''; } if (v.photo === 0) { p.ph = 0; docs['ph:' + p.id] = { d:'' }; } }
    else if (a === 'paid') { if (!w.final) no('The season is not over yet.'); const r = w.final.rows.find(x => x.id === v.id) || no('Not found.'); r.paid = !!v.paid; }
    else if (a === 'hook') { const u = String(v.url || '').trim(); if (u && !/^https:\/\/hooks\.slack\.com\/\S+$/.test(u)) no('That is not a Slack webhook link.'); docs.hook = { url:u }; }
    else if (a === 'hook_test') { if (!(docs.hook || {}).url) no('Save the webhook link first.'); posts.push('🌾 Test post from SMB Bayani Ville. It works!'); }
    else if (a === 'reset') { if (v.confirm !== 'RESET') no('Type RESET to confirm.'); if (w.final && w.final.rows.some(r => r.paid)) no('Payouts are already marked paid.'); docs.settings = { ...s, start:DEF.start }; s.start = DEF.start; const seed = crypto.randomUUID(); Object.assign(w, { seed, month:'', week:{ k:'', task:0, news:0 }, day:'', tr:5000, count:[0, 0, 0, 0, 0], done:[0, 0, 0, 0, 0], offers:[], feed:[], rates:[], final:null, lastWin:null }); P.forEach(p => Object.assign(p, fresh(p.id, p.name, p.lot, today), { ph:p.ph, bday:p.bday, hire:p.hire, status:p.status })); }
    else if (a !== 'get') no('Unknown admin action.');
    const est = w.final ? Object.fromEntries(w.final.rows.map(r => [r.id, r.php])) : payout(P, pot(w, s), s.cap);
    return { out:{ ok:true, ...out, settings:s, phase, today, pot:pot(w, s), rate:total(P) ? pot(w, s) / total(P) : 0, treasury:w.tr, goals:goalView(w, s), open:w.open, fair:w.fair, ann:w.ann, hook:!!(docs.hook || {}).url, final:w.final, players:P.sort((a, b) => a.lot - b.lot).map(p => ({ id:p.id, name:p.name, lot:p.lot, bg:p.bg, php:est[p.id] || 0, status:p.status, bday:p.bday, hire:p.hire, ph:p.ph, last:p.last })) }, posts };
  }

  const pid = who.pid, nm = String(body.playerName || '').trim().slice(0, 40), listed = t => String(t).toLowerCase().split(',').map(x => x.trim()).filter(Boolean).includes(nm.toLowerCase());
  if (!s.on && !listed(s.beta)) return { out:{ ok:true, status:'soon', start:s.start, pot:pot(w, s) }, posts };
  let p = docs['p:' + pid]; const op = body.op;
  if (op === 'join' && !p) { if (phase === 'done') no('This season is over.'); if (listed(s.exclude)) no('You run this game, so you cannot join the pot.'); if (etDate(now) > s.joinUntil) no('Joining closed for this season.'); const fr = freeLots(P); if (!fr.length) no('All lots are taken. Please tell Sir Rendy.'); const lot = body.lot == null ? fr[0] : pickLot(fr, body.lot); if (!nm) no('Your player name is missing.'); p = docs['p:' + pid] = fresh(pid, nm, lot, today); P.push(p); note(w, `${nm} claimed a lot. Welcome!`); }
  if (!p) return { out:{ ok:true, status:'join', ...shared(w, P, s, today, phase, null) }, posts };
  if (p.status !== 'active') return { out:{ ok:true, status:'closed', error:'Your lot is not active. Please ask Sir Rendy.' }, posts };
  if (!p.home) { p.home = newHome(); p.mat = [0, 0, 0]; p.md = ''; p.moved = 0; }
  if (phase === 'on') advance(p, w, s, today);
  let msg = ''; const h = p.home, got = [0, 0, 0], earn = (i, n) => { p.mat[i] += n; got[i] += n; };
  const pay = c => { const lack = c.map((n, i) => n > p.mat[i] ? `${n - p.mat[i]} more ${MAT[i]}` : '').filter(Boolean); if (lack.length) no(`You need ${lack.join(', ')}.`); c.forEach((n, i) => p.mat[i] -= n); };
  const play = () => { if (phase === 'pre') no(`The season starts on ${s.start}.`); if (phase === 'done') no('This season is over. Salamat sa paglalaro!'); };
  const act = () => { if (p.last !== today) { p.cond = Math.min(100, cond(p, today, s) + 10); p.last = today; } p.plays++; if (p.md !== today) { p.md = today; earn(0, 2); } }, move = () => { if (p.mv < 1) no('No moves left this shift. Your farm is set, so back to work!'); p.mv--; act(); };
  const other = id => { const o = docs['p:' + id]; if (!o || o.status !== 'active' || id === pid) no('That lot is not available.'); return o; }, item = k => ITEMS.includes(k) ? k : no('Pick an item.');
  const sign = (o, t) => { o.guest = [{ n:p.name, t, d:today }, ...o.guest].slice(0, 8); };

  if (op === 'tap') { play(); const i = int(body.i, 0, 11), t = p.tiles[i]; if (t && !t.p && t.a < CROPS[t.k].g) no('That crop is still growing.');
    if (t && t.p) { move(); t.p = 0; task(p, 5); msg = 'Pests cleared. The crop can grow again.'; }
    else if (t) { move(); let n = cond(p, today, s) < 60 ? 2 : 3; if (p.fert) { p.fert--; n += 2; } p.stock[t.k] += n; if (t.k === 'mais') task(p, 0); if (t.k === 'palay') bump(2, n); p.tiles[i] = null; msg = `Harvested ${n} ${t.k}.`; }
    else { const k = body.seed; if (!Object.hasOwn(CROPS, k)) no('Pick a seed first.'); if (p.coins < CROPS[k].s) no(`${k} seed costs ${CROPS[k].s} coins. Sell some harvest first.`); move(); p.coins -= CROPS[k].s; p.tiles[i] = { k, a:0 }; msg = `Planted ${k}.`; if (p.own.kal && p.coins >= CROPS[k].s) { const j = p.tiles.indexOf(null); if (j >= 0) { p.tiles[j] = { k, a:0 }; p.coins -= CROPS[k].s; msg += ' Your kalabaw planted a second plot.'; } } } }
  else if (op === 'sell') { play(); const k = item(body.k), n = p.stock[k]; if (!n) no(`You have no ${k} to sell.`); const v = n * prices(w, P)[k]; p.stock[k] = 0; p.coins += v; act(); msg = `Sold ${n} ${k} for ${v} coins.`; }
  else if (op === 'buy') { play(); const k = body.k; if (!Object.hasOwn(SHOP, k)) no('Item not found.'); if (k === 'fert' ? p.fert > 0 : p.own[k]) no('You already have that.'); if (p.bg < SHOP[k]) no(`That costs ${SHOP[k]} BG. You have ${p.bg}.`); p.bg -= SHOP[k]; w.tr += SHOP[k]; if (k === 'fert') p.fert = 3; else p.own[k] = 1; msg = `Bought for ${SHOP[k]} BG.`; }
  else if (op === 'puzzle') { play(); if (p.z) no('One try per shift. New puzzle next shift.'); const z = puzzle(w, pid, today), a = int(body.a, 0, 2); if (a === z.a) { p.z = 1; p.mv++; task(p, 4); bump(4, 1); earn(1, 2); msg = 'Correct! You earned 1 extra move.'; } else { p.z = 2; earn(1, 1); msg = `Not quite. The answer is ${z.o[z.a]}.`; } act(); }
  else if (op === 'stake') { play(); if (!stakeOpen(w, s, today, p)) no('The stake is locked for this month.'); const v = int(body.v, 10, 50); p.stake = v; msg = `${v}% is set for this month.`; }
  else if (op === 'visit') { play(); const o = other(body.to), k = body.kind === 'fed' ? 'fed' : 'wet', h = p.help[o.id] || (p.help[o.id] = {}); if (h[k]) no('You already did that here this shift.'); if (Object.values(p.help).filter(x => x.wet || x.fed).length >= 3 && !h.wet && !h.fed) no('You used all 3 visits this shift. Come back next shift.'); const first = !h.wet && !h.fed; h[k] = 1; advance(o, w, s, today); o[k] = 1; sign(o, k === 'wet' ? 'w' : 'f'); if (first) { p.coins += 5; o.coins += 5; o.cond = Math.min(100, o.cond + 2); task(p, 1); bump(0, 1); earn(2, 1); } act(); msg = first ? `Salamat! You and ${o.name} each get 5 coins.` : 'Done! The visit bonus was already paid.'; }
  else if (op === 'sign') { const o = other(body.to), h = p.help[o.id] || (p.help[o.id] = {}); if (h.s) no('You already left a sign here this shift.'); h.s = 1; sign(o, int(body.s, 0, SIGNS - 1)); o.heart = 1; msg = 'Your sign is up on their lot.'; }
  else if (op === 'offer') { play(); if (!w.open) no('Trading is closed right now.'); const g = item(body.g), y = item(body.w), a = int(body.gq, 1, 99), c = int(body.wq, 1, 99); if (g === y) no('Choose two different items.'); if (p.stock[g] < a) no(`You only have ${p.stock[g]} ${g}.`); if (w.offers.filter(o => o.pid === pid).length >= 3) no('You can have 3 open offers at a time.'); const u = a * BASE[g], v = c * BASE[y]; if (Math.max(u, v) / Math.min(u, v) > 1.25) no(`Not a fair trade yet. Yours is worth ${u} and theirs ${v}. Keep them within 25%.`); p.stock[g] -= a; w.offers.unshift({ id:crypto.randomUUID().slice(0, 8), pid, name:p.name, g, a, y, c }); msg = 'Your offer is posted at the plaza.'; }
  else if (op === 'unoffer') { const o = w.offers.find(x => x.id === body.id && x.pid === pid) || no('That offer is gone.'); w.offers = w.offers.filter(x => x !== o); p.stock[o.g] += o.a; msg = 'Offer cancelled. Your items are back.'; }
  else if (op === 'trade') { play(); if (!w.open) no('Trading is closed right now.'); const o = w.offers.find(x => x.id === body.id) || no('That offer is gone.'), q = other(o.pid); if (p.stock[o.y] < o.c) no(`You need ${o.c} ${o.y}. You have ${p.stock[o.y]}.`); w.offers = w.offers.filter(x => x !== o); p.stock[o.y] -= o.c; p.stock[o.g] += o.a; q.stock[o.y] += o.c; for (const [x, z] of [[p, q], [q, p]]) { if (x.wk.k !== w.week.k) x.wk = { k:w.week.k, n:0, t:0, with:[] }; if (!x.wk.with.includes(z.id)) { x.wk.with.push(z.id); task(x, 2); } } act(); msg = `Traded with ${q.name}: you got ${o.a} ${o.g}.`; }
  else if (op === 'give') { play(); const k = body.k === 'kamatis' ? 'kamatis' : 'mais', g = k === 'mais' ? 1 : 3, n = Math.min(int(body.n, 1, 99), s.targets[g] - w.count[g]); if (w.done[g]) no('That team goal is already done.'); if (p.stock[k] < n) no(`You need ${n} ${k}. You have ${p.stock[k]}.`); p.stock[k] -= n; bump(g, n); task(p, 3, n); act(); msg = `Salamat! ${n} ${k} added for the team.`; }
  else if (op === 'photo') { if (body.agree !== true) no('Tick the agreement box first.'); const d = String(body.data || ''); if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d) || d.length > 90000) no('That photo could not be used. Try another one.'); docs['ph:' + pid] = { d, at:new Date(now).toISOString() }; p.ph = now; msg = 'Your photo sign is up.'; }
  else if (op === 'photo_rm') { docs['ph:' + pid] = { d:'' }; p.ph = 0; msg = 'Your photo was removed.'; }
  else if (op === 'lot') { if (phase === 'done') no('This season is over.'); if (phase === 'on' && p.moved) no('You can change your lot once per season, and you already did.'); p.lot = pickLot(freeLots(P), body.lot); if (phase === 'on') p.moved = 1; msg = 'You moved to your new lot.'; }
  else if (op === 'build') { play(); const k = body.k, v = body.v;
    if (k === 'design') { const i = int(v, 0, HNAME.length - 1); if (h.own.includes(i)) no('You already have that design.'); pay(COST.design[i]); h.own.push(i); h.d = i; if (!h.r) h.r = 1; msg = `Your ${HNAME[i]} is ready!`; note(w, `${p.name} built a ${HNAME[i]}.`); }
    else if (k === 'size') { const i = h.zm + 1; if (i > 3) no('Your house is already the biggest size.'); if (i > COST.fits[h.l]) no('Expand your lot first to fit a bigger house.'); pay(COST.size[i]); h.zm = h.z = i; msg = 'Your house is bigger now!'; note(w, `${p.name} made their house bigger.`); }
    else if (k === 'land') { const i = h.l + 1; if (i > 2) no('Your lot is already the biggest size.'); pay(COST.land[i]); h.l = i; msg = 'Your lot is bigger now. You have more space to build.'; note(w, `${p.name} expanded their lot.`); }
    else if (k === 'extra') { if (!Object.hasOwn(COST.extra, v)) no('Item not found.'); if (h.xo.includes(v)) no('You already have that.'); pay(COST.extra[v]); h.xo.push(v); if (h.x.length < COST.spaces[h.l]) { h.x.push(v); msg = 'Built! Take a look at your lot.'; } else msg = 'Built and stored. Expand your lot or put something away to show it.'; }
    else no('Unknown action.'); }
  else if (op === 'style') { const k = body.k, v = body.v;
    if (k === 'design') { const i = int(v, 0, HNAME.length - 1); if (!h.own.includes(i)) no('Build that design first.'); h.d = i; }
    else if (k === 'size') { const i = int(v, 0, 3); if (i > h.zm) no('Build that size first.'); if (i > COST.fits[h.l]) no('Expand your lot first to fit a bigger house.'); h.z = i; }
    else if (k === 'roof') h.r = int(v, 0, COLORS - 1); else if (k === 'wall') h.w = int(v, 0, COLORS - 1);
    else if (k === 'extra') { if (!h.xo.includes(v)) no('Build that first.'); if (h.x.includes(v)) h.x = h.x.filter(x => x !== v); else { if (h.x.length >= COST.spaces[h.l]) no('No space left. Expand your lot or put something away first.'); h.x.push(v); } }
    else no('Unknown action.'); msg = 'Your lot is updated.'; }
  else if (op === 'sell_land') { play(); if (!h.l) no('Your original lot cannot be sold.'); const l = h.l - 1; if (h.z > COST.fits[l]) no('Switch to a smaller house first.'); if (h.x.length > COST.spaces[l]) no(`Put away some extras first. The smaller lot fits ${COST.spaces[l]}.`); COST.land[h.l].forEach((n, i) => p.mat[i] += Math.floor(n / 2)); h.l = l; msg = 'Sold back to the Bayani Bank. You got half of the materials back.'; }
  else if (op !== 'state' && op !== 'join') no('Unknown action.');
  if (got.some(Boolean)) msg = `${msg} +${got.map((n, i) => n ? `${n} ${i === 2 && n === 1 ? 'tile' : MAT[i]}` : '').filter(Boolean).join(', ')}.`.trim();
  const z = puzzle(w, pid, today), est = w.final ? (w.final.rows.find(r => r.id === pid) || {}).php || 0 : payout(P, pot(w, s), s.cap)[pid] || 0;
  return { out:{ ok:true, status:'live', msg, ...shared(w, P, s, today, phase, pid), me:{ id:pid, lot:p.lot, bg:p.bg, php:est, stake:p.stake, stakeOpen:phase === 'on' && stakeOpen(w, s, today, p), coins:p.coins, stock:p.stock, tiles:p.tiles, mv:p.mv, fert:p.fert, own:p.own, z:p.z, help:p.help, hist:p.hist, note:p.note, guest:p.guest, trophies:p.trophies, wk:p.wk.k === w.week.k ? p.wk.n : 0, mat:p.mat, home:h, canMove:phase === 'pre' || phase === 'on' && !p.moved }, cost:COST, puzzle:phase === 'on' ? { q:z.q, o:z.o, a:p.z ? z.a : null } : null }, posts };
}
function fresh(id, name, lot, today) { return { id, name, lot, joined:today, status:'active', bg:1000, stake:30, coins:START_COINS, stock:zero(), tiles:Array(12).fill(null), d:add(today, -1), last:today, mv:MOVES, z:0, plays:0, fert:0, own:{}, help:{}, wk:{ k:'', n:0, t:0, with:[] }, cond:100, hist:[], note:'', guest:[], trophies:0, ph:0, bday:'', hire:'', mat:[0, 0, 0], md:'', home:newHome(), moved:0 }; }
const stakeOpen = (w, s, today, p) => { const a = add(w.month + '-01', -1); return between(a < p.joined ? add(p.joined, -1) : a, today, s).length <= 3 || between(a < add(s.start, -1) ? add(s.start, -1) : a, today, s).length <= 3; };
const freeLots = P => { const u = new Set(P.map(p => p.lot)); return [...Array(LOTS).keys()].filter(i => !u.has(i)); };
const pickLot = (fr, v) => { v = int(v, 0, LOTS - 1); if (!fr.includes(v)) no('That lot is already taken. Please choose another one.'); return v; };
const goalView = (w, s) => w.count.map((n, i) => ({ n, t:s.targets[i], done:!!w.done[i] }));
function shared(w, P, s, today, phase, pid) { const A = holds(P), t = total(P), rows = live(P).filter(p => p.wk.k === w.week.k && p.wk.n > 0).sort((a, b) => b.wk.n - a.wk.n || a.wk.t - b.wk.t).slice(0, 5).map(p => ({ id:p.id, name:p.name, n:p.wk.n }));
  return { phase, today, moves:MOVES, free:freeLots(P), start:s.start, end:s.end, pests:today >= s.pestStart, pot:w.final ? w.final.pot : pot(w, s), potMax:s.base + 5 * s.per, per:s.per, cap:s.cap, rate:w.final ? w.final.rate : t ? pot(w, s) / t : 0, avg:A.length ? t / A.length : 1000, rates:w.rates, month:w.month, wx:weather(w, today), nx:weather(w, nextShift(today, s)), news:w.week.news, task:w.week.task, prize:s.prize, week:rows, lastWin:w.lastWin || null, prices:prices(w, P), goals:goalView(w, s), offers:w.offers, open:w.open, fair:w.fair, ann:w.ann, feed:w.feed, treasury:w.tr,
    lots:live(P).map(p => ({ id:p.id, name:p.name, lot:p.lot, bg:p.bg, tier:Math.min(2, (p.home || {}).d || 0), home:(h => [h.d, h.z, h.l, h.r, h.w, h.x])(p.home || newHome()), cond:cond(p, today, s), ph:p.ph, wet:p.d === today && p.wet ? 1 : 0, fed:p.d === today && p.fed ? 1 : 0, heart:p.guest.some(g => typeof g.t === 'number' && g.d === today) ? 1 : 0, crop:({ palay:0, mais:1, kamatis:2 })[(p.tiles.find(Boolean) || {}).k] || 0, trophies:p.trophies, trees:p.hire ? Math.max(0, Number(today.slice(0, 4)) - Number(p.hire.slice(0, 4)) - (today.slice(5) < p.hire.slice(5) ? 1 : 0)) : 0, bday:p.bday && p.bday === today.slice(5) ? 1 : 0, guest:p.guest.slice(0, 5) })) }; }

// ---------- wiring
async function handle(body, env) {
  if (body.op === 'getphoto') { if (!await env.tokenOk(body.playerId, body.token)) return { ok:false, auth:true }; return { ok:true, d:((await env.one('ph:' + String(body.id))) || {}).d || '' }; }
  let who; if (body.action === 'admin') { if (!await env.pinOk(body.pin)) return { ok:false, error:'Please log in to admin again.' }; who = { admin:true }; }
  else { const pid = String(body.playerId || ''); if (!pid || pid.length > 80) return { ok:false, error:'Log in first.' }; if (!await env.tokenOk(pid, body.token)) { const d = await env.all(); const s = { ...DEF, ...((d.settings || {}).data || {}) }; const b = String(s.beta).toLowerCase().split(',').map(x => x.trim()).filter(Boolean).includes(String(body.playerName || '').trim().toLowerCase()); return { ok:false, auth:true, status:s.on || b ? 'login' : 'soon', start:s.start, error:'Enter your PIN.' }; } who = { pid }; }
  for (let k = 0; k < 6; k++) { const raw = await env.all(), docs = {}, was = {}; for (const id in raw) { docs[id] = structuredClone(raw[id].data); was[id] = JSON.stringify(docs[id]); }
    let r; try { r = run(docs, body, env.now(), who); } catch (e) { if (e instanceof Oops) return { ok:false, error:e.message }; throw e; }
    const ch = Object.keys(docs).filter(id => was[id] !== JSON.stringify(docs[id])).map(id => ({ id, rev:id.startsWith('ph:') ? -1 : raw[id] ? raw[id].rev : 0, data:docs[id] }));
    for (const c of ch) if (c.rev === -1) c.rev = await env.rev(c.id);
    if (!ch.length || await env.commit(ch)) { const hook = (docs.hook || {}).url; if (hook && r.posts.length) await env.post(hook, r.posts); return r.out; } }
  return { ok:false, error:'The game is busy. Please try again.' };
}


return { handle, DEF, nextShift, etDate };
})();
