import { Lightning } from "@inco/lightning-js/lite";
import { handleTypes, type HexString } from "@inco/lightning-js";
import { bytesToHex, pad, toHex, type PublicClient } from "viem";
import { DARK_WATERS_ADDRESS } from "./contract";

let zapPromise: ReturnType<typeof Lightning.baseSepoliaTestnet> | null = null;

export function getZap() {
  if (!zapPromise) {
    zapPromise = Lightning.baseSepoliaTestnet();
  }
  return zapPromise;
}

const getFeeAbi = [
  {
    inputs: [],
    name: "getFee",
    outputs: [{ internalType: "uint256", name: "", type: "uint256" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

/** Fee for one newEuint256/newEbool ciphertext ingest, read from Inco's executor. */
export async function getIncoFee(publicClient: PublicClient) {
  const zap = await getZap();
  return publicClient.readContract({
    address: zap.executorAddress as `0x${string}`,
    abi: getFeeAbi,
    functionName: "getFee",
  });
}

/** Encrypts an 8x8 ship bitmap for commitBoard(gameId, ciphertext). */
export async function encryptBoard(bitmap: bigint, accountAddress: `0x${string}`) {
  const zap = await getZap();
  return zap.encrypt(bitmap, {
    accountAddress,
    dappAddress: DARK_WATERS_ADDRESS,
    handleType: handleTypes.euint256,
  });
}

/**
 * Fetches the attested reveal for a public handle (from BoardCommitted / ShotFired
 * events) and formats it as the (attestation, signatures) pair confirmBoard /
 * resolveFire expect. No wallet signature needed — DarkWaters uses e.reveal(),
 * not e.allow(), so attestedReveal works for anyone.
 */
export async function revealHandle(handle: `0x${string}`) {
  const zap = await getZap();
  const paddedHandle = pad(handle, { size: 32 });
  const [result] = await zap.attestedReveal([paddedHandle as HexString]);

  const signatures = result.covalidatorSignatures.map((sig: Uint8Array) =>
    bytesToHex(sig)
  );
  const value = result.plaintext.value;
  const encodedValue = pad(toHex(value), { size: 32 });

  return {
    attestation: { handle: result.handle, value: encodedValue },
    signatures,
    value,
  };
}
