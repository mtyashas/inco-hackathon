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

Not yet scaffolded — see `CLAUDE.md` Phase 2.

## Deployed addresses

**Base Sepolia (chain id 84532)**

- `DarkWaters`: [`0x4C5b47F85CC90773868266ACd8bCC51d2C514651`](https://sepolia.basescan.org/address/0x4C5b47F85CC90773868266ACd8bCC51d2C514651)
- Deploy tx: [`0x023572fcfd3d29b8a9d8d7797f0625c9c9d27ae2775bb8b9713ff55b07aea24c`](https://sepolia.basescan.org/tx/0x023572fcfd3d29b8a9d8d7797f0625c9c9d27ae2775bb8b9713ff55b07aea24c)

Full-game tx hashes (place → fire → win) to follow once a scripted playthrough is run against this deployment.

## Demo video

TBD.
