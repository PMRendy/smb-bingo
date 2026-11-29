# BINGO Night Extras — backend handoff (for Viktor)

**Goal:** Hula ng Bola, Lucky Number, side prizes, jackpot, power-ups, tension meter, reactions, pet cheers and the Thursday Client Pod Night are now on the BINGO tab. The front end is done (`bingo-extras.js` + `bingo-auto.js` v1.1). **No new tables or functions are needed.** Please check the 3 points below. Each is a quick check, or a small change only if the check fails.

## How it uses the existing backend

| What | Endpoint (already in use) | Notes |
|---|---|---|
| Player data per game (guesses, lucky number, power-ups, side claims, reactions, payout flags) | `smb-bingo-backend` `/state/merge` | Stored in `game.playerMarks[playerId]` under keys that aren't card numbers: `xh`, `xl`, `xu`, `xs`, `xr`, `xpaid`. Shared per-game data is in `game.playerMarks['__bx']`. Same idea as the Auto Validate claim stamp (`playerMarks[pid].claim`). |
| Settings / pods / jackpot | `/state` (top-level DB keys) | `DB.bxCfg`, `DB.bxPods`, `DB.bxJackpot`. Same as `DB.autoBingo`. |
| Stakes + power-up costs | `/give-tokens` player → `default_25` (admin pool) | Hula 1–3, Bantay 3, Wild Daub 10, Doble 5 |
| Payouts | `/give-tokens` `default_25` → player | Same as the existing token-prize payout |
| Pod Night flag | `game.pod = true` | Set by Auto Start on the Thursday shift |

Every `/give-tokens` call now also sends `reason` (for example `bingo_hula`, `bingo_bantay`, `bingo_side-line`, `bingo_jackpot`, `bingo_pod`). Unknown fields should be ignored today.

## Please check

1. **`/give-tokens` works after the first ball.** Ask/Give is only shown in the lobby, but Hula and power-ups move tokens from a player to `default_25` **during** the game. If the server blocks player transfers once `lobbyOpen` is false, allow it when `toPlayerId` is the admin pool (`default_25`).
2. **`/state/merge` keeps unknown keys.** Inside `playerMarks[pid]` it must keep non-numeric keys like `xh` and `xpaid` (union-merge them like card marks), and keep the `'__bx'` entry even though it isn't a real player. Also keep top-level `bxCfg`, `bxPods` and `bxJackpot`. If Auto Validate's `claim` stamp survives today, this already works.
3. **Nothing on the server loops over `playerMarks` expecting only real player IDs.** If something does (a leaderboard, the card validator), it should skip `'__bx'`.

## Optional (only if you have spare credits)

- **Transaction History labels:** use `reason` to show "Hula ng Bola", "Wild Daub", "Side prize", "Jackpot" and "Pod Night" instead of "Give", and count player → `default_25` transfers with a `bingo_` reason in **Spent this shift**.
- **Pet XP for marks:** +2 XP to the player's active pet per correct mark. The UI already shows the pet cheering; XP needs the `pet` action.

## Safety note

Payouts run in the browser, through the same `/give-tokens` call the existing token-prize payout already uses. That means someone with dev tools could still call it directly; the extras don't add a new hole. If you ever lock `/give-tokens` down (for example, admin pool → player only with the admin PIN), tell Sir Rendy. The extras payouts would then need one small `bingo_extras_payout` action.
