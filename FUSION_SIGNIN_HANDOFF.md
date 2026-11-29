# Fusion Lab sign-in — game-only version (for Viktor)

**Change of plan:** Sir Rendy wants everything to happen inside the game app. **Do not use the staff-portal relay**, and don't change the time tracker app. Please remove the portal-session (Bearer token) check from the `fusion` action and use this **Fusion PIN** check instead. The front-end is done (`fusion-lab.js`).

How it works: the first time a player opens the Lab, they create their own 4–6 digit **Fusion PIN**. The server checks it and returns a random session token (valid for one shift). The page sends `token` with every player op. No new login system, nothing outside bingo-games.

## 1. SQL

```sql
create table if not exists bingo_fusion_auth (
  player_id    text primary key,
  pin_hash     text not null,
  salt         text not null,
  fails        int  not null default 0,
  locked_until timestamptz,
  token_hash   text,
  token_exp    timestamptz,
  updated_at   timestamptz not null default now()
);
```

Add a secret env var `FUSION_PEPPER` (any long random string).

## 2. Code (top of `fusion()`, before the existing player ops)

```ts
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map(b => b.toString(16).padStart(2, '0')).join('');
const PEPPER = Deno.env.get('FUSION_PEPPER') || '';
const randHex = (n = 32) => Array.from(crypto.getRandomValues(new Uint8Array(n))).map(b => b.toString(16).padStart(2, '0')).join('');

async function issueToken(db, pid: string){
  const token = randHex(), exp = new Date(Date.now() + 14 * 3600e3).toISOString();   // one shift
  await db.from('bingo_fusion_auth').update({ token_hash: await sha(token), token_exp: exp, fails: 0, locked_until: null, updated_at: new Date().toISOString() }).eq('player_id', pid);
  return { ok:true, token };
}

// inside fusion(body), after `if (body.op === 'admin') …` and after reading pid:
const auth = await db.from('bingo_fusion_auth').select('*').eq('player_id', pid).maybeSingle().then(r => r.data);
const pinOk = (p: unknown) => typeof p === 'string' && /^\d{4,6}$/.test(p);

if (body.op === 'pin_set'){
  if (auth) return err('You already have a Fusion PIN. Enter it, or ask Sir Rendy to reset it.');
  if (!pinOk(body.pin) || body.pin === '1234' || /^(\d)\1+$/.test(body.pin)) return err('Pick a 4–6 digit PIN that is not too obvious.');
  const salt = randHex(16);
  await db.from('bingo_fusion_auth').insert({ player_id: pid, salt, pin_hash: await sha(salt + body.pin + PEPPER) });
  return issueToken(db, pid);
}
if (body.op === 'login'){
  if (!auth) return { ok:false, auth:true, pinSet:false, settings:c, error:'Create your Fusion PIN first.' };
  if (auth.locked_until && new Date(auth.locked_until) > new Date()) return err('Too many wrong tries. Try again in 15 minutes.');
  if (!pinOk(body.pin) || await sha(auth.salt + body.pin + PEPPER) !== auth.pin_hash){
    const fails = (auth.fails || 0) + 1;
    await db.from('bingo_fusion_auth').update({ fails, locked_until: fails >= 5 ? new Date(Date.now() + 15 * 60e3).toISOString() : null }).eq('player_id', pid);
    return err(fails >= 5 ? 'Too many wrong tries. Try again in 15 minutes.' : 'Wrong PIN.');
  }
  return issueToken(db, pid);
}
// every other player op (including 'state' and 'use') needs a valid token for THIS player
const tokOk = auth && auth.token_hash && auth.token_exp && new Date(auth.token_exp) > new Date()
  && typeof body.token === 'string' && body.token.length === 64 && await sha(body.token) === auth.token_hash;
if (!tokOk) return { ok:false, auth:true, pinSet: !!auth, settings: c,
  error: auth ? 'Enter your Fusion PIN.' : 'Create your Fusion PIN.' };
```

Notes:
- The `auth:true` reply still includes `settings`, so the page can show "Coming soon" while the Lab is Off.
- The token is stored hashed. A new login replaces the old token, so signing in on another device signs out the first one.

## 3. Admin

- `get`: add `pins: { [player_id]: true }` for every row in `bingo_fusion_auth`. The admin tab shows who has a PIN.
- New `adminAction: 'pin_reset'` (same admin PIN check), payload `{ playerId }`: delete that player's `bingo_fusion_auth` row. The player creates a new PIN on their next visit.

## 4. Remove

- The Bearer / portal-wallet session check, and anything that reads the staff portal session. `fusion-portal-relay.js` is not used, and the time tracker app is not touched.

## 5. Test (Lab still Off, then beta)

1. `state` with no token: `{ ok:false, auth:true, pinSet:false, settings:{…} }`. The page shows "Coming soon".
2. Add a beta tester. On their Fusion tab: "Create your Fusion PIN". Saving it opens the Lab. A second `pin_set` is refused.
3. Reload the tab: still signed in (same browser tab). A new tab or another player: asked for the PIN.
4. Five wrong PINs: locked for 15 minutes.
5. Admin → 🔐 Fusion PINs → reset: the player is asked to create a new PIN.
6. Calling any op with another player's `playerId` and your token: `auth:true` (refused).


---

## UPDATE: one-time setup codes (closes the "claim first" gap)

Viktor's fix, approved by Sir Rendy. **The front-end is already updated** to these exact names.

**Table:** add 2 columns
```sql
alter table bingo_fusion_auth alter column pin_hash drop not null, alter column salt drop not null;
alter table bingo_fusion_auth add column if not exists setup_hash text, add column if not exists setup_exp timestamptz;
```

**Admin `adminAction: 'setup_code'`** (admin PIN check), payload `{ playerId }`:
- Make an 8-character code from `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (no 0/O/1/I/L).
- Upsert the row: `setup_hash = sha(code + PEPPER)`, `setup_exp = now + 48 h`, **and clear** `pin_hash`, `salt`, `token_hash`, `token_exp`, `fails`, `locked_until` (so a new code also signs out the old PIN).
- Return `{ ok:true, code, expiresAt }`. The code is only shown to the admin once.
- This **replaces** `pin_reset`. Remove it.

**Player `op:'pin_set'`**, body `{ pin, setupCode }`:
- Refuse unless the row has `setup_hash`, `setup_exp > now`, and `sha(upper(setupCode) + PEPPER) === setup_hash`. Error: `"That setup code isn't right or has expired. Ask Sir Rendy for a new one."`
- Count wrong codes in `fails` with the same 5-tries / 15-minute lock as `login`.
- On success: save the PIN (salt + hash), set `setup_hash = null`, `setup_exp = null` (single use), then `issueToken`.
- A player with a PIN and no active setup code gets `"You already have a Fusion PIN."`

**Auth reply / `get`:**
- `pinSet` = the row has a `pin_hash`.
- Admin `get` → `pins` lists only players with a `pin_hash`.

**`login` and token checks:** unchanged.

**Test:**
1. `pin_set` with no code → refused.
2. Admin "get code" → code shown. `pin_set` with the wrong code 5× → locked. With the right code → PIN saved and signed in. The same code again → refused.
3. "Reset code" for a player with a PIN → their old token and PIN stop working. The new code lets them set a new PIN.
4. A code older than 48 h → refused.
