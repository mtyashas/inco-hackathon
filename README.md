# Dark Waters


Fully onchain 2-player Battleship where board state is encrypted with [Inco Lightning](https://docs.inco.org). Neither player, nor anyone reading the chain, can see ship positions — hits and misses are computed directly on encrypted state, and only the result (hit/miss, win/loss) is ever revealed.

Built for the **Inco x Megapot Summer Game Jam 2026** (Inco track).

## What it does

- 8x8 grid, 3 ships per player (sizes 2, 3, 4), placed horizontally or vertically.
- Each player's board is a single encrypted 64-bit bitmap (`euint256`) — one storage slot, not 64 separate encrypted cells.
- Flow: `createGame` → opponent `joinGame` → both players `commitBoard` + `confirmBoard` → alternating `fire` + `resolveFire` → win when all 9 ship cells are hit.
- A stalling opponent can be timed out via `claimTimeout` after `TIMEOUT_BLOCKS` (300 blocks) of inactivity.

## Inco usage (core loop, not bolted on)

- **Board commitment:** `commitBoard` accepts an encrypted ciphertext, converts it to a handle via `e.newEuint256`, and validates the ship-cell count *on the encrypted bitmap* using a SWAR popcount built from `add`/`sub`/`and`/`shr`/`mul` — no ship positions are ever decrypted to check this.
- **Two-transaction attested reveal:** validity (`commitBoard` → `confirmBoard`) and shot results (`fire` → `resolveFire`) both follow Inco's reveal → off-chain attested-decrypt → on-chain verify pattern (`e.reveal`, `zap.attestedDecrypt`, `e.requireEqual`). Nothing is trusted client-side.
- **Hit detection:** `fire` tests a single bit of the opponent's encrypted board (`ebool`) without decrypting the rest of the grid; only that one bit's result is later attested and revealed.
- Access control (`allow`/`allowThis`) on every encrypted handle is what keeps ship positions private — see `contracts/src/DarkWaters.sol` and `CLAUDE.md` for the full pattern reference.

## Repo layout

```
contracts/   Foundry project — src/DarkWaters.sol, test/DarkWaters.t.sol, script/Deploy.s.sol
web/         Next.js frontend (wagmi + viem + @inco/lightning-js) — in progress
```

## Run instructions

### Contracts

```bash
cd contracts
npm install   # pulls @inco/lightning + transitive deps into node_modules
forge test    # 6/6 passing locally
forge build
```

### Frontend

```bash
cd web
npm install
npm run dev   # http://localhost:3000
```

Connect a wallet on Base Sepolia, create or join a game, place ships, and play. Each `commitBoard`/`fire` is followed by an automatic client-side reveal + `confirmBoard`/`resolveFire` — the UI chains both transactions per action.

### Scripted full-game verification

```bash
cd web
set -a && source ../contracts/.env && set +a
npx tsx scripts/play-full-game.ts
```

Spins up a fresh burner as player2 (funded from the `PRIVATE_KEY` wallet), plays a complete game against the live Base Sepolia deployment, and prints every tx hash. See results below.

## Deployed addresses

**Base Sepolia (chain id 84532)**

- `DarkWaters`: [`0x4C5b47F85CC90773868266ACd8bCC51d2C514651`](https://sepolia.basescan.org/address/0x4C5b47F85CC90773868266ACd8bCC51d2C514651)
- Deploy tx: [`0x023572fcfd3d29b8a9d8d7797f0625c9c9d27ae2775bb8b9713ff55b07aea24c`](https://sepolia.basescan.org/tx/0x023572fcfd3d29b8a9d8d7797f0625c9c9d27ae2775bb8b9713ff55b07aea24c)

### Full game playthrough — game #3, player1 wins

Ran via `web/scripts/play-full-game.ts`. Both players committed encrypted 9-cell boards (sizes 4/3/2), then alternated `fire`/`resolveFire` — player1 hit all 9 of player2's ship cells for the win, confirmed on-chain (`phase: Finished`, `winner: 0xb710497F...`).

| Step | Tx |
|---|---|
| `createGame` | [`0x738682ce...4d47a`](https://sepolia.basescan.org/tx/0x738682ceb6c84a0c95d0a66d1ad46b87c102e918c33d2998df14debdee24d47a) |
| `joinGame` | [`0x8ff2409d...9f5b`](https://sepolia.basescan.org/tx/0x8ff2409d1ace8845feba8e57b64135dddd03c3442d65f1aec992a35af59f9f5b) |
| player1 `commitBoard` + `confirmBoard` | [`0x8b4fd590...12cf`](https://sepolia.basescan.org/tx/0x8b4fd590b9f928c80f87bed292e8d1af312f7a97a10c7e60ba45d257150912cf) → [`0x234fa165...8ceec`](https://sepolia.basescan.org/tx/0x234fa16593330bc90eadc11bb73a73122c364b12c54481799104eb076038ceec) |
| player2 `commitBoard` + `confirmBoard` | [`0x726603ab...000d1e`](https://sepolia.basescan.org/tx/0x726603ab236ba35c28c1f71dd43f7901689a3fcd2d17b953b9baf4eb93000d1e) → [`0x89739b48...a7ecc9`](https://sepolia.basescan.org/tx/0x89739b4813c5b54b07f1f161e3735624895ac895387d188cba14e58fb9a7ecc9) |
| 9× player1 `fire`/`resolveFire` (all hits) | first: [`0x7dde46d1...aaa8c`](https://sepolia.basescan.org/tx/0x7dde46d1fb3987052022890faa4ec28497e4872ac4a59792f8df65ee739aaa8c) → winning shot resolve: [`0xb4ac40d8...b46f11`](https://sepolia.basescan.org/tx/0xb4ac40d89121eb7b856f7c10dddc1d6dcbe1da63e9bae6b2d4a056b710b46f11) |
| 8× player2 `fire`/`resolveFire` (all misses, safe cells) | first: [`0xcf7ad3f7...98884d`](https://sepolia.basescan.org/tx/0xcf7ad3f7ac26019558c6f4927344133b0729219f21b084011cf666a53d98884d) |

Full 20-transaction log (every individual fire/resolve pair) is printed by the script itself — re-run it for a fresh complete trace.

## Demo video

TBD.
