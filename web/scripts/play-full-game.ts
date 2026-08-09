// Scripted full game (place -> fire -> win) against the live Base Sepolia
// deployment, per CLAUDE.md's verification requirement. Run from web/ with
// PRIVATE_KEY and BASE_SEPOLIA_RPC_URL in the environment, e.g.:
//   set -a && source ../contracts/.env && set +a && npx tsx scripts/play-full-game.ts
import { createPublicClient, createWalletClient, http, parseEther, pad, toHex, bytesToHex } from "viem";
import { privateKeyToAccount, generatePrivateKey } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { Lightning } from "@inco/lightning-js/lite";
import { handleTypes, type HexString } from "@inco/lightning-js";
import { darkWatersAbi } from "../abi/darkWaters";

const DARK_WATERS_ADDRESS = "0x4C5b47F85CC90773868266ACd8bCC51d2C514651" as const;
const GRID_SIZE = 8;
const RPC_URL = process.env.BASE_SEPOLIA_RPC_URL ?? "https://sepolia.base.org";

const publicClient = createPublicClient({ chain: baseSepolia, transport: http(RPC_URL) });

function bitIndex(x: number, y: number) {
  return y * GRID_SIZE + x;
}

function shipBitmap(cells: number[]) {
  let bitmap = 0n;
  for (const c of cells) bitmap |= 1n << BigInt(c);
  return bitmap;
}

// Fixed non-overlapping layouts, sizes 4+3+2 = 9 cells each.
const player1Ships = [0, 1, 2, 3, 16, 17, 18, 32, 33]; // rows 0/2/4, cols 0-3
const player2Ships = [4, 5, 6, 7, 20, 21, 22, 36, 37]; // same shapes, shifted right
const missCells = [48, 49, 50, 51, 52, 53, 54, 55]; // row 6, empty on both boards

async function makeWallet(privateKey: `0x${string}`) {
  const account = privateKeyToAccount(privateKey);
  const walletClient = createWalletClient({ account, chain: baseSepolia, transport: http(RPC_URL) });
  return { account, walletClient };
}

async function revealHandle(handle: `0x${string}`) {
  const zap = await Lightning.baseSepoliaTestnet();
  const paddedHandle = pad(handle, { size: 32 });
  const [result] = await zap.attestedReveal([paddedHandle as HexString]);
  const signatures = result.covalidatorSignatures.map((sig: Uint8Array) => bytesToHex(sig));
  const encodedValue = pad(toHex(result.plaintext.value), { size: 32 });
  return { attestation: { handle: result.handle, value: encodedValue }, signatures, value: result.plaintext.value };
}

async function getIncoFee() {
  const zap = await Lightning.baseSepoliaTestnet();
  return publicClient.readContract({
    address: zap.executorAddress as `0x${string}`,
    abi: [
      {
        inputs: [],
        name: "getFee",
        outputs: [{ internalType: "uint256", name: "", type: "uint256" }],
        stateMutability: "view",
        type: "function",
      },
    ] as const,
    functionName: "getFee",
  });
}

const txLog: { step: string; hash: string }[] = [];
function logTx(step: string, hash: string) {
  txLog.push({ step, hash });
  console.log(`[${step}] https://sepolia.basescan.org/tx/${hash}`);
}

/** Waits for a receipt and throws if it reverted — waitForTransactionReceipt
 *  alone does NOT check status, so a silently-reverted tx would otherwise let
 *  the script carry on with stale state. */
async function confirm(step: string, hash: `0x${string}`) {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") {
    throw new Error(`${step} reverted on-chain: ${hash}`);
  }
  logTx(step, hash);
  return receipt;
}

const ZERO_HANDLE = "0x0000000000000000000000000000000000000000000000000000000000000000" as const;

/** The public RPC's replicas don't have strong read-after-write consistency —
 *  a read immediately after a confirmed tx can still see pre-tx state (handle
 *  comes back as all zeros). Poll until it's actually populated. */
async function readHandleWithRetry(
  args: Parameters<typeof publicClient.readContract>[0],
  attempts = 10,
  delayMs = 1500
) {
  for (let i = 0; i < attempts; i++) {
    const handle = (await publicClient.readContract(args)) as `0x${string}`;
    if (handle !== ZERO_HANDLE) return handle;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error("Handle still zero after retries — read stayed stale too long");
}

async function commitAndConfirm(
  label: string,
  account: ReturnType<typeof privateKeyToAccount>,
  walletClient: Awaited<ReturnType<typeof makeWallet>>["walletClient"],
  gameId: bigint,
  ships: number[]
) {
  const zap = await Lightning.baseSepoliaTestnet();
  const bitmap = shipBitmap(ships);
  const ciphertext = await zap.encrypt(bitmap, {
    accountAddress: account.address,
    dappAddress: DARK_WATERS_ADDRESS,
    handleType: handleTypes.euint256,
  });
  const fee = await getIncoFee();

  const commitHash = await walletClient.writeContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "commitBoard",
    args: [gameId, ciphertext],
    value: fee,
    gas: 2_000_000n,
  });
  await confirm(`${label} commitBoard`, commitHash);

  const handle = await readHandleWithRetry({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "pendingBoardValidHandle",
    args: [gameId, account.address],
  });

  const { attestation, signatures, value } = await revealHandle(handle);
  if (value !== true) throw new Error(`${label}: board rejected as invalid`);

  const confirmHash = await walletClient.writeContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "confirmBoard",
    args: [gameId, attestation, signatures],
    gas: 800_000n,
  });
  await confirm(`${label} confirmBoard`, confirmHash);
}

async function fireAndResolve(
  label: string,
  account: ReturnType<typeof privateKeyToAccount>,
  walletClient: Awaited<ReturnType<typeof makeWallet>>["walletClient"],
  gameId: bigint,
  cellIndex: number
) {
  const x = cellIndex % GRID_SIZE;
  const y = Math.floor(cellIndex / GRID_SIZE);

  const fireHash = await walletClient.writeContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "fire",
    args: [gameId, x, y],
    gas: 500_000n,
  });
  await confirm(`${label} fire(${x},${y})`, fireHash);

  const handle = await readHandleWithRetry({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "pendingShotHandle",
    args: [gameId],
  });

  const { attestation, signatures, value } = await revealHandle(handle);
  const hit = value === true;

  const resolveHash = await walletClient.writeContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "resolveFire",
    args: [gameId, hit, attestation, signatures],
    gas: 500_000n,
  });
  await confirm(`${label} resolveFire -> ${hit ? "HIT" : "miss"}`, resolveHash);

  return hit;
}

async function main() {
  const player1Key = process.env.PRIVATE_KEY as `0x${string}` | undefined;
  if (!player1Key) throw new Error("Set PRIVATE_KEY in web/.env (funded Base Sepolia wallet)");

  const player2Key = generatePrivateKey();
  console.log("Generated player2 burner:", privateKeyToAccount(player2Key).address);

  const { account: p1, walletClient: p1Wallet } = await makeWallet(player1Key);
  const { account: p2, walletClient: p2Wallet } = await makeWallet(player2Key);

  // Fund player2 with enough for gas + Inco fees across the whole game.
  const fundHash = await p1Wallet.sendTransaction({ to: p2.address, value: parseEther("0.02") });
  await confirm("fund player2", fundHash);

  const { result: gameId } = await publicClient.simulateContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "createGame",
    account: p1,
  });
  const createHash = await p1Wallet.writeContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "createGame",
    gas: 300_000n,
  });
  await confirm("player1 createGame", createHash);
  console.log("gameId:", gameId);

  const joinHash = await p2Wallet.writeContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "joinGame",
    args: [gameId as bigint],
    gas: 300_000n,
  });
  await confirm("player2 joinGame", joinHash);

  await commitAndConfirm("player1", p1, p1Wallet, gameId as bigint, player1Ships);
  await commitAndConfirm("player2", p2, p2Wallet, gameId as bigint, player2Ships);

  // player1 fires at every one of player2's ship cells; player2 fires at safe miss cells in between.
  for (let i = 0; i < player2Ships.length; i++) {
    const hit = await fireAndResolve("player1", p1, p1Wallet, gameId as bigint, player2Ships[i]);
    if (!hit) throw new Error("Expected a hit on player2's ship cell");

    if (i < player2Ships.length - 1) {
      await fireAndResolve("player2", p2, p2Wallet, gameId as bigint, missCells[i]);
    }
  }

  const finalGame = await publicClient.readContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "games",
    args: [gameId as bigint],
  });
  console.log("Final game state:", finalGame);
  console.log("\n=== TX LOG ===");
  for (const { step, hash } of txLog) console.log(`${step}: ${hash}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
