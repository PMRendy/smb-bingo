# Bayani Fusion Lab — backend handoff (for Viktor)

**Goal:** players fuse two Lv 50 pets into one fused pet (2 pet slots, 2 abilities, no passive drop). **Front-end is done** (`fusion-lab.js` + small hooks in `bingo-extras.js`, `vouchers.js`, `bayani-park.js`, `bayani-raid.js`, `bayani-city.js`, `index.html`). Until `action:"fusion"` answers, players see "Coming soon" and nothing else changes.

**Your part, kept as small as possible:** 1 table, 1 new action in `bingo-games` (code below, ~200 lines, wire 6 helpers you already have), 1 line in `buy_egg`, and allow 4 new voucher kinds. Everything else (BINGO abilities, art, admin UI) is front-end.

Why the fused pet is **not** in the pets array: then the pet-care cron, Pet Race, Bayani Park, trades and the evolution chart need **zero** changes. The two parent pets are simply deleted.

## 1. SQL

```sql
create table if not exists bingo_fusion (
  player_id   text primary key,
  player_name text,
  data        jsonb not null,          -- the fused pet / pod (shape below)
  traded_once boolean not null default false,
  updated_at  timestamptz not null default now()
);
-- settings + burn counters live in bingo_game_settings: keys 'fusion' and 'fusion_burn'
```

`data` shape:
```json
{"id":"fz_…","a":"dog","b":"cat","name":"Docat","parents":[{"id":"…","name":"Bantay","species":"dog","level":52}],
 "startShift":"2026-11-30","hatchShift":"2026-12-07","totalShifts":5,
 "tier":1,"abil":["b_wild","b_doble"],"streak":0,"lastFed":null,"dropToday":0,
 "usesSinceFeed":0,"games":[],"uses":{"b_wild":"<bingo game id>"},"coach":null}
```

## 2. Helpers you already have (map these names)

| Name in the code | What it is |
|---|---|
| `getPets(pid)` / `setPets(pid, pets)` | the same pet list the `pet` action reads/writes |
| `debit(pid, n, reason)` / `credit(pid, n, reason)` | the token helper the `pet` action uses; `debit` throws on low balance; both return the new balance |
| `getVouchers(pid)` / `setVouchers(pid, list)` | the `voucher` storage (`{id, kind, name, uses, from}`) |
| `getSetting(key)` / `setSetting(key, val)` | `bingo_game_settings` |
| `etDate()`, `isOffShift(iso, hol)`, `nextWorkShift(iso, hol)`, `loadHolidays(db)` | from HOLIDAY_HANDOFF.md |
| `checkPin(pin)` | the same admin PIN check as the other `admin` actions |

## 3. The action (paste into bingo-games, `if (body.action === 'fusion') return fusion(body)`)

```ts
const FZ_DEF = { on:false, beta:'', unlockLv:50, fuseCost:150, rerollCost:50, shifts:5, feedFee:3, feedDrop:5,
  tier2:100, tier3:200, tierBonus2:2, tierBonus3:4, streakAt:5, streakBonus:3, useBonus:1, dropCap:25,
  sell1:25, sell2:40, sell3:60, tradeFee:50, tradeCards:5, wheelFee:100, wheelTier:3, wheelStreak:10, wheelGames:3,
  abil:{ b_wild:true, b_bantay:true, b_doble:true } };
const ABIL_KEYS = ['b_wild','b_bantay','b_doble','r_burst','r_shield','c_roll','c_rent','p_double','p_combo'];
const ABIL_GAME: Record<string,string> = { b:'BINGO', r:'Pet Race', c:'Bayani City', p:'Park / Raid' };
const CATS = ['cat_bone','cat_scale','cat_medal','cat_permit'];
const err = (e: string) => ({ ok:false, error:e });
const SP: Record<string,string> = { dog:'Dog',cat:'Cat',parrot:'Parrot',arowana:'Arowana',goldfish:'Goldfish',rabbit:'Rabbit',chicken:'Chicken',
  goat:'Goat',cow:'Cow',hamster:'Hamster',turtle:'Turtle',snake:'Snake',spider:'Spider',frog:'Frog',gecko:'Gecko' };
const fusedName = (a: string, b: string) => a === b ? `2-Headed ${SP[a]}` :
  SP[a].slice(0, Math.ceil(SP[a].length / 2)) + SP[b].slice(Math.floor(SP[b].length / 2)).toLowerCase();

async function fzCfg(){ const s = await getSetting('fusion') || {}; return { ...FZ_DEF, ...s, abil:{ ...FZ_DEF.abil, ...(s.abil || {}) } }; }
async function burn(k: string, n: number){ const b = await getSetting('fusion_burn') || {}; b[k] = (b[k] || 0) + n; await setSetting('fusion_burn', b); }
function roll2(c){ const pool = ABIL_KEYS.filter(k => c.abil[k]); const a = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
  const b = pool[Math.floor(Math.random() * pool.length)]; return [a, b].filter(Boolean); }
function workShiftsBetween(from: string, to: string, hol){ let n = 0, d = from; while (d < to){ d = nextWorkShift(d, hol); if (d <= to) n++; } return n; }
function addWorkShifts(from: string, n: number, hol){ let d = from; for (let i = 0; i < n; i++) d = nextWorkShift(d, hol); return d; }
function prevWorkShift(iso: string, hol){ let d = iso; for (let i = 0; i < 30; i++){ const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); d = x.toISOString().slice(0, 10); if (!isOffShift(d, hol)) return d; } return d; }

// What the player sees: hides abilities while it's a pod, adds shiftsLeft/status/fedToday.
function viewOf(f, today: string, hol){
  if (!f) return null;
  const hatched = today >= f.hatchShift;
  return { ...f, status: hatched ? 'fused' : 'pod', abil: hatched ? f.abil : null,
    shiftsLeft: hatched ? 0 : workShiftsBetween(today, f.hatchShift, hol) || 1,
    fedToday: f.lastFed === today, dropToday: f.lastFed === today ? f.dropToday : 0 };
}

async function fusion(body){
  const db = /* your client */ null, hol = await loadHolidays(db), c = await fzCfg(), today = etDate();
  if (body.op === 'admin') return fusionAdmin(body, c, today, hol);
  const pid = String(body.playerId || ''); if (!pid) return err('Login first.');
  const row = await db.from('bingo_fusion').select('*').eq('player_id', pid).maybeSingle().then(r => r.data);
  let f = row?.data?.retired ? null : (row?.data || null); const traded = !!row?.traded_once;
  const save = async (data, extra = {}) => { await db.from('bingo_fusion').upsert({ player_id:pid, player_name:body.playerName || '', data, traded_once:traded, ...extra, updated_at:new Date().toISOString() }); };
  const reply = async (x = {}) => ({ ok:true, settings:c, me:{ fusion:viewOf(f, today, hol), tradedOnce:traded || !!x.tradedOnce },
    pets: await getPets(pid), vouchers: await getVouchers(pid), ...x });

  if (body.op === 'state') return reply();
  const beta = String(c.beta || '').toLowerCase().split(',').map(s => s.trim()).includes(String(body.playerName || '').toLowerCase());
  if (!c.on && !beta) return err('Fusion Lab is closed for now.');
  const v = viewOf(f, today, hol);
  const off = isOffShift(today, hol);

  switch (body.op){
    case 'fuse': {
      if (f) return err('You already have a fused pet.');
      const pets = await getPets(pid), A = pets.find(p => p.id === body.petA), B = pets.find(p => p.id === body.petB);
      if (!A || !B || A.id === B.id) return err('Pick two of your pets.');
      for (const p of [A, B]) if (p.status !== 'alive' || Number(p.level || 1) < c.unlockLv) return err(`Both pets must be alive and Lv ${c.unlockLv}+.`);
      const vs = await getVouchers(pid);
      for (const k of CATS) if (!vs.some(x => x.kind === k && (x.uses ?? 1) > 0)) return err('You need all 4 catalysts.');
      const tokens = await debit(pid, c.fuseCost, 'fusion_fuse');                 // throws if too poor
      for (const k of CATS){ const x = vs.find(y => y.kind === k && (y.uses ?? 1) > 0); x.uses = (x.uses ?? 1) - 1; }
      await setVouchers(pid, vs.filter(x => (x.uses ?? 1) > 0));
      await setPets(pid, pets.filter(p => p.id !== A.id && p.id !== B.id));
      f = { id:'fz_' + crypto.randomUUID().slice(0, 8), a:A.species, b:B.species, name:fusedName(A.species, B.species),
        parents:[A, B].map(p => ({ id:p.id, name:p.name, species:p.species, level:p.level })),
        startShift:today, hatchShift:addWorkShifts(today, c.shifts, hol), totalShifts:c.shifts,
        tier:1, abil:roll2(c), streak:0, lastFed:null, dropToday:0, usesSinceFeed:0, games:[], uses:{}, coach:null };
      await save(f); await burn('fuse', c.fuseCost);
      return reply({ tokens });
    }
    case 'feed': {
      if (!v || v.status !== 'fused') return err('Nothing to feed yet.');
      if (off) return err('Holiday/weekend pause. Balik next shift!');
      if (f.lastFed === today) return err('Already fed this shift.');
      let tokens = await debit(pid, c.feedFee, 'fusion_feed');
      f.streak = f.lastFed === prevWorkShift(today, hol) ? (f.streak || 0) + 1 : 1;
      const drop = Math.min(c.dropCap, c.feedDrop + (f.tier === 2 ? c.tierBonus2 : f.tier === 3 ? c.tierBonus3 : 0)
        + (f.streak >= c.streakAt ? c.streakBonus : 0) + (f.usesSinceFeed || 0) * c.useBonus);
      tokens = await credit(pid, drop, 'fusion_drop');
      f.lastFed = today; f.dropToday = drop; f.usesSinceFeed = 0;
      await save(f); await burn('feed', c.feedFee); await burn('drops', drop);
      return reply({ tokens });
    }
    case 'tier': {
      if (!v || v.status !== 'fused' || f.tier >= 3) return err('Can\'t upgrade.');
      const cost = f.tier === 1 ? c.tier2 : c.tier3, tokens = await debit(pid, cost, 'fusion_tier');
      f.tier++; await save(f); await burn('tier', cost); return reply({ tokens });
    }
    case 'reroll': {
      if (!v || v.status !== 'fused') return err('Wait for it to hatch.');
      const tokens = await debit(pid, c.rerollCost, 'fusion_reroll');
      f.abil = roll2(c); f.uses = {}; await save(f); await burn('reroll', c.rerollCost); return reply({ tokens });
    }
    case 'use': {   // BINGO power-ups call this; ref = BINGO game id
      const k = String(body.ability || ''), ref = String(body.ref || '');
      if (!v || v.status !== 'fused' || !f.abil.includes(k) || !c.abil[k]) return err('No such ability.');
      if (body.blackout) return err('Abilities are off in Blackout games.');
      if (!ref || f.uses[k] === ref) return err('Already used this game.');
      f.uses[k] = ref; f.usesSinceFeed = (f.usesSinceFeed || 0) + 1;
      const g = ABIL_GAME[k[0]]; if (g && !f.games.includes(g)) f.games.push(g);
      await save(f); return reply();
    }
    case 'coach': {
      if (!v || v.status !== 'fused') return err('Wait for it to hatch.');
      const pets = await getPets(pid); f.coach = pets.some(p => p.id === body.petId) ? body.petId : null;
      await save(f); return reply();
    }
    case 'sell': {
      if (!v || v.status !== 'fused') return err('Wait for it to hatch.');
      const refund = f.tier === 3 ? c.sell3 : f.tier === 2 ? c.sell2 : c.sell1, tokens = await credit(pid, refund, 'fusion_sell');
      await db.from('bingo_fusion').delete().eq('player_id', pid); f = null; await burn('refund', refund);
      return reply({ tokens, refund });
    }
    case 'trade': {
      if (!v || v.status !== 'fused') return err('Wait for it to hatch.');
      if (traded) return err('You already used the Blackout trade.');
      const tokens = await debit(pid, c.tradeFee, 'fusion_trade');
      const vs = await getVouchers(pid);
      vs.push({ id:'v_' + crypto.randomUUID().slice(0, 8), kind:'bingo_card', name:'Blackout Card', uses:c.tradeCards, from:'Fusion Lab trade' });
      await setVouchers(pid, vs);
      await save({ retired:true }, { traded_once:true });   // keeps the once-only flag, frees the slot
      f = null; await burn('trade', c.tradeFee);
      return reply({ tokens, tradedOnce:true });
    }
  }
  return err('Unknown op.');
}

async function fusionAdmin(body, c, today, hol){
  if (!checkPin(body.pin)) return err('Wrong PIN.');
  const p = body.payload || {};
  if (body.adminAction === 'save'){
    const s = { ...FZ_DEF, ...p.settings }; for (const k of Object.keys(FZ_DEF)) if (typeof FZ_DEF[k] === 'number') s[k] = Math.max(0, Math.round(Number(s[k]) || 0));
    s.on = !!s.on; s.beta = String(s.beta || '').slice(0, 500); s.abil = Object.fromEntries(ABIL_KEYS.map(k => [k, !!(p.settings?.abil || {})[k]]));
    if (s.unlockLv < 1 || s.shifts < 1 || s.dropCap < 1) return err('Check the numbers.');
    await setSetting('fusion', s); return { ok:true, settings:s };
  }
  if (body.adminAction === 'remove'){ await db.from('bingo_fusion').delete().eq('player_id', String(p.playerId)); return { ok:true }; }
  // 'get'
  const rows = await db.from('bingo_fusion').select('*').then(r => r.data || []);
  const fusions = rows.filter(r => r.data && !r.data.retired).map(r => ({ playerId:r.player_id, playerName:r.player_name, ...viewOf(r.data, today, hol), abil:r.data.abil }));
  return { ok:true, settings:c, burn: await getSetting('fusion_burn') || {}, fusions };
}
```

Note: after a trade the row stays with `data:{retired:true}` and `traded_once = true`, so the player can fuse again but can't trade twice.

## 4. Pet slots (1 line in `buy_egg`)

Where `buy_egg` checks `alivePets.length >= maxPets`, add 2 when the player has a fused pet:

```ts
const fz = await db.from('bingo_fusion').select('data').eq('player_id', pid).maybeSingle().then(r => r.data?.data);
const used = alivePets.length + (fz && !fz.retired ? 2 : 0);   // use `used` in the existing check
```

The front-end already counts it the same way.

## 5. Voucher kinds

Allow these 4 kinds anywhere vouchers are validated (admin `voucher_grant`, Park loot payout, Raid chest payout): `cat_bone`, `cat_scale`, `cat_medal`, `cat_permit`. They are only consumed by `fuse`, so voucher "use" doesn't need to handle them. If those places already accept any kind string, nothing to do.

Also: a `bingo_card` voucher named "Blackout Card" is redeemed exactly like a normal BINGO card voucher. The portal only shows its Use button during Blackout games.

## 6. Optional (only if you have spare credits)

- **Auto catalysts:** at Pet Race payout, give top 5 one `cat_medal`. At Bayani City season end, give top 3 one `cat_permit`. Until then Sir Rendy hands them out from Admin → Bayani City → 🎟️ Give voucher. (Mystic Bone and Boss Scale already work through the Park loot table and the Raid chest table.)
- **Non-BINGO abilities** (they stay Off in the admin pool until these exist). Each is one check where that game already charges or rolls. Call a tiny helper `fzUse(pid, key, ref)` that returns true once per `ref` (same logic as `op:'use'`):
  - Pet Race `r_burst` / `r_shield`: on the coached pet (`data.coach`), once per race id.
  - Bayani City `c_roll`: +1 roll per shift. `c_rent`: 25% off one rent payment per shift.
  - Raid `p_double`: one hit counts 2 damage at 1 🪙. `p_combo`: one combo at 1× cost. Once per raid id.
- **Ganzo's Pin Wheel:** not built yet. The fused pet tab only shows its requirements.

## 7. Test

1. Before deploying: the Fusion Lab tab says "Coming soon". Admin tab says "Backend not live yet".
2. Admin → 🧪 Fusion Lab: turn On (or add a beta tester), Save. Give a player all 4 catalysts from Bayani City → 🎟️ Vouchers.
3. Player with two Lv 50 pets: fuse. Balance −150, both pets gone, catalysts gone, pod shows "5 working shifts left". Buying an egg now counts the pod as 2 slots.
4. Set `hatchShift` to today in the row: the pet hatches with 2 abilities. Feed: −3 then +drop. Feed again: "Already fed".
5. Start a non-Blackout BINGO game. The power-up with the matching ability shows "🧬 FREE". Using it costs 0 and a second use that game costs the normal price. In a Blackout game it always costs the normal price.
6. Sell: pet gone, refund by tier. Trade: 5-use "Blackout Card" voucher, and the trade can't be used again.
7. Admin tab: burn counters move. The art queue lists the pod with its art file name.
