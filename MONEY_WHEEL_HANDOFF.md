# Sir Rendy's Money Wheel — backend handoff (for Viktor)

**Goal:** once a month a player sacrifices their hatched fused pet (+ spin fee) for one spin at real pesos. **Front-end is done** (`money-wheel.js`, a small rename in `fusion-lab.js`, 1 script tag in `index.html`). Until these ops answer, players see "Coming soon" and admin shows "Backend not live yet".

**Your part, kept small:** no new table. Add 2 player ops + 5 admin actions to the existing `fusion` action (same file, same helpers, same Fusion PIN session token check as FUSION_SIGNIN_HANDOFF.md). Settings and the log go in `bingo_game_settings`.

Builds on FUSION_HANDOFF.md / FUSION_SIGNIN_HANDOFF.md: `fzCfg()`, `burn()`, `viewOf()`, `getPets/setPets`, `getVouchers/setVouchers`, `debit/credit`, `getSetting/setSetting`, `etDate()`, `isOffShift()`, `loadHolidays()`, `checkPin()`, and your token check (call it `checkToken(body)` below).

## 1. Storage (`bingo_game_settings` keys)

| Key | Value |
|---|---|
| `wheel` | settings object (shape = `MW_DEF` below), saved by admin |
| `wheel_log` | array of spins, newest first, keep the last ~500 |
| `wheel_hook` | Slack webhook URL (never returned to the browser) |
| `wheel_gold_announced` | `"YYYY-MM"` of the last Golden Slice unlock post |

Log row: `{ id, at, month:"2026-12", playerId, playerName, petName, petTier, key, label, php, capped, cappedPhp, chest:{k,label}|null, paid:false, ref }`

## 2. Code

```ts
const MW_DEF = { on:false, beta:'', headline:1000, goldPct:0.0000001, goldBurnGoal:0, goldTier:1,
  goldGames:{ race:true, city:true, park:true, marathon:true, bingo:true },
  odds:{ p5:22, p10:16, p20:11, chest:9, p50:7, p100:3, p200:1, p300:0.5, p400:0.3, p500:0.2 },
  budget:1500, startDay:1, endDay:19, slackMin:100, slackSpin:true, slackGold:true,
  chest:{ egg:true, care:true, bingo:true, blackout:true, spin:true, cat_bone:true, cat_scale:true, cat_medal:true, cat_permit:true, tok25:false } };
const PHP = { p5:5, p10:10, p20:20, p50:50, p100:100, p200:200, p300:300, p400:400, p500:500 };
const CHEST = { egg:'🥚 Pet egg', care:'🐾 Pet Care Pack', bingo:'🎟️ Free BINGO card', blackout:'🎟️ Blackout Card', spin:'🎡 Free spin',
  cat_bone:'🦴 Mystic Bone', cat_scale:'🐉 Boss Scale', cat_medal:'🏅 Race Medal', cat_permit:'📜 Lab Permit', tok25:'🪙 25 SMB Tokens' };

async function mwCfg(){ const s = await getSetting('wheel') || {};
  return { ...MW_DEF, ...s, odds:{ ...MW_DEF.odds, ...(s.odds || {}) }, chest:{ ...MW_DEF.chest, ...(s.chest || {}) }, goldGames:{ ...MW_DEF.goldGames, ...(s.goldGames || {}) } }; }
const monthOf = (iso: string) => iso.slice(0, 7);                       // etDate() is the shift date, "YYYY-MM-DD"
const nextMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const rand01 = () => { const a = new Uint32Array(2); crypto.getRandomValues(a); return (a[0] * 2 ** 21 + (a[1] >>> 11)) / 2 ** 53; };  // fine enough for 1-in-a-billion

function windowOf(w, today: string, hol){
  const day = Number(today.slice(8, 10)), mon = new Date(today + 'T12:00:00Z').toLocaleDateString('en-US', { month:'short', timeZone:'UTC' });
  const from = `${mon} ${w.startDay}`, to = `${mon} ${w.endDay}`;
  if (day < w.startDay) return { open:false, from, to, reason:`Opens ${from}` };
  if (day > w.endDay)   return { open:false, from, to, reason:`Closed for this month. Opens again on day ${w.startDay}.` };
  if (isOffShift(today, hol)) return { open:false, from, to, reason:'Weekend/holiday. Balik next shift!' };
  return { open:true, from, to };
}

// ── YOU WIRE THESE (each is one query on tables you already have) ─────────
// Did the player take part in that game during month `ym`? Any of: bought a card / entered / placed a pet / joined.
async function playedThisMonth(pid: string, ym: string){
  return {
    bingo:    /* bought ≥1 BINGO card in a game this month (Mon–Thu or Blackout) */ false,
    race:     /* has a Pet Race entry in a race that ran this month */ false,
    city:     /* is a player in a Bayani City season active this month (made ≥1 roll this month) */ false,
    park:     /* placed a pet in Bayani Park this month (or hit in a raid) */ false,
    marathon: /* joined the current World Marathon season (or made a move this month) */ false,
  };
}
// Sum of every token debit (all games, all players) this month, from the same ledger debit() writes. Only used if goldBurnGoal > 0.
async function teamBurnThisMonth(ym: string){ return 0; }
// Post to Slack via the same server-side poster the other games use. url = wheel_hook, else the Mini Games hook.
async function mwSlack(text: string){ const url = await getSetting('wheel_hook') || /* games hook */ ''; if (url) await postSlack(url, text); }
// Give one chest item. Egg = same object buy_egg creates, without charging (the sacrifice just freed 2 slots).
async function giveChest(pid: string, k: string){
  if (k === 'egg'){ const pets = await getPets(pid); pets.push(/* newEgg() — same as buy_egg */); await setPets(pid, pets); return; }
  if (k === 'tok25'){ await credit(pid, 25, 'wheel_chest'); return; }
  const v = { care:['pet_care_pack', 'Pet Care Pack', 3], bingo:['bingo_card', 'Free BINGO card', 1], blackout:['bingo_card', 'Blackout Card', 1],
    spin:['spin', 'Free spin', 1], cat_bone:['cat_bone', 'Mystic Bone', 1], cat_scale:['cat_scale', 'Boss Scale', 1],
    cat_medal:['cat_medal', 'Race Medal', 1], cat_permit:['cat_permit', 'Lab Permit', 1] }[k];
  const vs = await getVouchers(pid); vs.push({ id:'v_' + crypto.randomUUID().slice(0, 8), kind:v[0], name:v[1], uses:v[2], from:"Sir Rendy's Money Wheel" }); await setVouchers(pid, vs);
}
// ──────────────────────────────────────────────────────────────────────────

function goldLiveFor(w, f, played, teamBurn){
  for (const k of Object.keys(w.goldGames)) if (w.goldGames[k] && !played[k]) return false;
  if (w.goldBurnGoal > 0 && teamBurn < w.goldBurnGoal) return false;
  if (w.goldTier > 1 && (!f || (f.tier || 1) < w.goldTier)) return false;
  return true;
}

async function wheelState(pid, name, c, today, hol, f){
  const w = await mwCfg(), ym = monthOf(today), log = await getSetting('wheel_log') || [];
  const played = pid ? await playedThisMonth(pid, ym) : {}, teamBurn = w.goldBurnGoal > 0 ? await teamBurnThisMonth(ym) : 0;
  if (w.slackGold && w.goldBurnGoal > 0 && teamBurn >= w.goldBurnGoal && (await getSetting('wheel_gold_announced')) !== ym){
    await setSetting('wheel_gold_announced', ym);
    await mwSlack(`✨ Team goal reached! The ₱${w.headline.toLocaleString()} Golden Slice on Sir Rendy's Money Wheel can now be unlocked this month.`);
  }
  const mine = log.filter(x => x.playerId === pid);
  return { wheel:{ settings:w }, fz:{ wheelFee:c.wheelFee, wheelTier:c.wheelTier, wheelStreak:c.wheelStreak, wheelGames:c.wheelGames },
    month:ym, nextMonth:nextMonth(ym), window:windowOf(w, today, hol), team:{ burn:teamBurn },
    me:{ fusion:viewOf(f, today, hol), spunThisMonth:mine.some(x => x.month === ym), played,
         history:mine.slice(0, 12).map(x => ({ month:x.month, petName:x.petName, label:x.label, php:x.php, paid:x.paid })) } };
}
```

### Player ops (inside `fusion(body)`, next to the other ops)

`wheel_state` must still answer when the token is missing: return `{ ok:false, auth:true, ...await wheelState(pid, …) }` so the wheel and requirements render, and the page sends the player to the Fusion Lab to sign in. `wheel_spin` needs a valid token like every other op.

```ts
    case 'wheel_state': {
      const st = await wheelState(pid, body.playerName, c, today, hol, f);
      if (!(await checkToken(body))) return { ok:false, auth:true, needLogin:true, ...st };
      return { ok:true, ...st, pets: await getPets(pid), vouchers: await getVouchers(pid) };
    }
    case 'wheel_spin': {
      // checkToken already enforced above for non-state ops
      const w = await mwCfg(), ym = monthOf(today);
      const beta = String(w.beta || '').toLowerCase().split(',').map(s => s.trim()).includes(String(body.playerName || '').toLowerCase());
      if (!w.on && !beta) return err('The Money Wheel is closed for now.');
      if (!windowOf(w, today, hol).open) return err(windowOf(w, today, hol).reason);
      const log = await getSetting('wheel_log') || [];
      if (log.some(x => x.playerId === pid && x.month === ym)) return err('You already spun this month.');
      if (body.ref && log.some(x => x.ref === body.ref)) return err('Already spun.');      // double-click guard
      if (!v || v.status !== 'fused') return err('You need a hatched fused pet.');
      if ((f.tier || 1) < c.wheelTier) return err(`Your fused pet must be ★${c.wheelTier}.`);
      if ((f.streak || 0) < c.wheelStreak) return err(`You need a ${c.wheelStreak}-shift care streak.`);
      if ((f.games || []).length < c.wheelGames) return err(`Use abilities in ${c.wheelGames} different games first.`);

      const played = await playedThisMonth(pid, ym), teamBurn = w.goldBurnGoal > 0 ? await teamBurnThisMonth(ym) : 0;
      const goldLive = goldLiveFor(w, f, played, teamBurn);

      // 1) pay: fee (throws if too poor) + the pet is gone — BEFORE rolling
      const tokens0 = await debit(pid, c.wheelFee, 'fusion_wheel');
      const pet = { name:f.name, tier:f.tier || 1 };
      await db.from('bingo_fusion').delete().eq('player_id', pid); f = null;     // frees the 2 slots, player may fuse again
      await burn('wheel', c.wheelFee);

      // 2) roll on the server
      const table = [['gold', goldLive ? w.goldPct : 0], ...Object.entries(w.odds)];
      let r = rand01() * 100, key = 'bokya';
      for (const [k, p] of table){ r -= Number(p) || 0; if (r < 0){ key = k; break; } }
      let php = key === 'gold' ? w.headline : (PHP[key] || 0), capped = false, cappedPhp = 0;

      // 3) monthly cash cap → chest instead
      const paidOrOwed = log.filter(x => x.month === ym).reduce((a, x) => a + (x.php || 0), 0);
      if (php > 0 && paidOrOwed + php > w.budget){ capped = true; cappedPhp = php; php = 0; key = 'chest'; }

      // 4) chest
      let chest = null;
      if (key === 'chest'){ const pool = Object.keys(w.chest).filter(k => w.chest[k]); const k = pool[Math.floor(rand01() * pool.length)] || 'care';
        await giveChest(pid, k); chest = { k, label:CHEST[k] }; }

      const label = php > 0 ? `₱${php.toLocaleString()}` : key === 'bokya' ? 'Bokya' : chest.label;
      const row = { id:'w_' + crypto.randomUUID().slice(0, 8), at:new Date().toISOString(), month:ym, playerId:pid, playerName:body.playerName || '',
        petName:pet.name, petTier:pet.tier, key, label, php, capped, cappedPhp, chest, paid:false, ref:body.ref || '' };
      log.unshift(row); await setSetting('wheel_log', log.slice(0, 500));

      // 5) Slack
      let slack = false;
      if (php >= w.slackMin && php > 0){ await mwSlack(`💰 ${row.playerName} offered ${pet.name} to Sir Rendy's Money Wheel and won *₱${php.toLocaleString()}*!${key === 'gold' ? ' ✨ GOLDEN SLICE!' : ''}`); slack = true; }
      else if (w.slackSpin){ await mwSlack(`🕯️ Nag-alay si ${row.playerName} kay Sir Rendy's Money Wheel: ${pet.name} → ${label}`); slack = true; }

      const tokens = key === 'chest' && chest.k === 'tok25' ? tokens0 + 25 : tokens0;
      return { ok:true, tokens, pets: await getPets(pid), vouchers: await getVouchers(pid),
        result:{ key: capped ? 'chest' : key, php, label, chest, capped, cappedPhp, petName:pet.name, slack },
        state: await wheelState(pid, body.playerName, c, today, hol, null) };
    }
```

Important: the page animates to `result.key`, so return the key that was actually paid (`chest` when capped). Never re-roll after charging.

### Admin actions (inside `fusionAdmin`, same PIN check)

```ts
  if (body.adminAction === 'wheel_get'){
    const w = await mwCfg(), ym = monthOf(today), log = await getSetting('wheel_log') || [];
    const hookOwn = !!(await getSetting('wheel_hook'));
    return { ok:true, wheel:{ settings:w }, fz:{ wheelFee:c.wheelFee, wheelTier:c.wheelTier, wheelStreak:c.wheelStreak, wheelGames:c.wheelGames },
      month:ym, team:{ burn: w.goldBurnGoal > 0 ? await teamBurnThisMonth(ym) : 0 }, log:log.slice(0, 200),
      hook:{ own:hookOwn, fallback: hookOwn ? '' : 'games' } };
  }
  if (body.adminAction === 'wheel_save'){
    const s = { ...MW_DEF, ...p.settings };
    for (const k of ['headline','goldPct','goldBurnGoal','goldTier','budget','startDay','endDay','slackMin']) s[k] = Math.max(0, Number(s[k]) || 0);
    s.odds = Object.fromEntries(Object.keys(MW_DEF.odds).map(k => [k, Math.max(0, Number((p.settings.odds || {})[k]) || 0)]));
    s.chest = Object.fromEntries(Object.keys(MW_DEF.chest).map(k => [k, !!(p.settings.chest || {})[k]]));
    s.goldGames = Object.fromEntries(Object.keys(MW_DEF.goldGames).map(k => [k, !!(p.settings.goldGames || {})[k]]));
    s.on = !!s.on; s.beta = String(s.beta || '').slice(0, 500); s.slackSpin = !!s.slackSpin; s.slackGold = !!s.slackGold;
    const total = Object.values(s.odds).reduce((a, v) => a + v, 0) + s.goldPct;
    if (total > 100) return err('Chances add up to more than 100%.');
    if (s.startDay < 1 || s.endDay < s.startDay || s.endDay > 31) return err('Check the window days.');
    if (!Object.values(s.chest).some(Boolean)) return err('Pick at least one chest item.');
    await setSetting('wheel', s); return { ok:true, settings:s };
  }
  if (body.adminAction === 'wheel_paid'){
    const log = await getSetting('wheel_log') || [], x = log.find(r => r.id === p.id); if (!x) return err('Not found.');
    x.paid = !!p.paid; await setSetting('wheel_log', log); return { ok:true };
  }
  if (body.adminAction === 'wheel_hook'){ const u = String(p.url || '').trim();
    if (u && !/^https:\/\/hooks\.slack\.com\//.test(u)) return err('Not a Slack webhook URL.');
    await setSetting('wheel_hook', u || null); return { ok:true }; }
  if (body.adminAction === 'wheel_hook_test'){ await mwSlack('💰 Test from Sir Rendy\'s Money Wheel.'); return { ok:true }; }
```

## 3. Rules recap (what the server enforces)

- One spin per player per calendar month (shift date), inside day `startDay`–`endDay`, weekdays only, holidays skipped.
- Needs a hatched fused pet that meets the Fusion settings `wheelTier` / `wheelStreak` / `wheelGames`, plus `wheelFee` tokens.
- The fused pet is deleted on spin (both slots free). Fee is burned (`fusion_burn.wheel`).
- Golden Slice (`headline` ₱, `goldPct` %) only counts in the roll when the player joined every checked game this month (`goldGames`), plus the optional team burn goal and pet tier. Otherwise its chance is 0.
- Cash over the monthly `budget` (₱ paid + owed this month) turns into a chest.
- PHP wins are only **logged**. Sir Rendy pays them through payroll and clicks "Mark paid". Nothing touches the time tracker app.
- Players don't see percentages; the page only shows the prize list.

## 4. Test

1. Admin → 💰 Money Wheel loads without the red banner. Turn it On with yourself as beta, Save.
2. Give a test player a ★3 fused pet with streak ≥ 10 and 3 games (or lower the Fusion wheel requirements to 1/0/0 for the test).
3. Player → 💰 Money Wheel: all boxes green → Sacrifice & Spin → wheel lands on the logged prize; the pet is gone from Fusion Lab and My Pets; fee taken.
4. Spin again → "You already spun this month."
5. Set budget to 0 → a cash result becomes a chest with "over cap" in the admin log.
6. Mark paid / undo works. Slack Test posts.
