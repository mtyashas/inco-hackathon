"use client";

import { useCallback } from "react";
import { useAccount, usePublicClient, useWalletClient } from "wagmi";
import { darkWatersAbi, DARK_WATERS_ADDRESS } from "@/lib/contract";
import { encryptBoard, revealHandle, getIncoFee } from "@/lib/inco";

export function useDarkWatersGame() {
  const { address } = useAccount();
  const publicClient = usePublicClient();
  const { data: walletClient } = useWalletClient();

  const requireClients = useCallback(() => {
    if (!walletClient || !publicClient || !address) {
      throw new Error("Connect your wallet first");
    }
    return { walletClient, publicClient, address };
  }, [walletClient, publicClient, address]);

  const createGame = useCallback(async () => {
    const { walletClient, publicClient, address } = requireClients();
    const { request, result } = await publicClient.simulateContract({
      address: DARK_WATERS_ADDRESS,
      abi: darkWatersAbi,
      functionName: "createGame",
      account: address,
    });
    const hash = await walletClient.writeContract(request);
    await publicClient.waitForTransactionReceipt({ hash });
    return result as bigint;
  }, [requireClients]);

  const joinGame = useCallback(
    async (gameId: bigint) => {
      const { walletClient, publicClient, address } = requireClients();
      const { request } = await publicClient.simulateContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "joinGame",
        args: [gameId],
        account: address,
      });
      const hash = await walletClient.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash });
    },
    [requireClients]
  );

  /** Reveals the pending board-validity handle and calls confirmBoard. Split out
   *  from commitAndConfirmBoard so an interrupted flow (commit succeeded, confirm
   *  didn't) can be retried without re-committing — commitBoard would otherwise
   *  revert with AlreadyCommitted. */
  const revealAndConfirmBoard = useCallback(
    async (gameId: bigint) => {
      const { walletClient, publicClient, address } = requireClients();

      const handle = (await publicClient.readContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "pendingBoardValidHandle",
        args: [gameId, address],
      })) as `0x${string}`;

      const { attestation, signatures, value } = await revealHandle(handle);
      if (value !== true) {
        throw new Error("Invalid board: must place exactly 9 ship cells (sizes 2, 3, 4)");
      }

      const { request } = await publicClient.simulateContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "confirmBoard",
        args: [gameId, attestation, signatures],
        account: address,
      });
      const confirmHash = await walletClient.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash: confirmHash });
    },
    [requireClients]
  );

  /** Encrypts + commits the board, then reveals and confirms in one flow. */
  const commitAndConfirmBoard = useCallback(
    async (gameId: bigint, bitmap: bigint) => {
      const { walletClient, publicClient, address } = requireClients();

      const ciphertext = await encryptBoard(bitmap, address);
      const fee = await getIncoFee(publicClient);

      const commitHash = await walletClient.writeContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "commitBoard",
        args: [gameId, ciphertext],
        value: fee,
      });
      await publicClient.waitForTransactionReceipt({ hash: commitHash });

      await revealAndConfirmBoard(gameId);
    },
    [requireClients, revealAndConfirmBoard]
  );

  /** Fires at (x, y), then reveals and resolves. Returns whether it was a hit. */
  const fireAndResolve = useCallback(
    async (gameId: bigint, x: number, y: number) => {
      const { walletClient, publicClient, address } = requireClients();

      const fireHash = await walletClient.writeContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "fire",
        args: [gameId, x, y],
      });
      await publicClient.waitForTransactionReceipt({ hash: fireHash });

      const handle = (await publicClient.readContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "pendingShotHandle",
        args: [gameId],
      })) as `0x${string}`;

      const { attestation, signatures, value } = await revealHandle(handle);
      const hit = value === true;

      const { request } = await publicClient.simulateContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "resolveFire",
        args: [gameId, hit, attestation, signatures],
        account: address,
      });
      const resolveHash = await walletClient.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash: resolveHash });

      return hit;
    },
    [requireClients]
  );

  const claimTimeout = useCallback(
    async (gameId: bigint) => {
      const { walletClient, publicClient, address } = requireClients();
      const { request } = await publicClient.simulateContract({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        functionName: "claimTimeout",
        args: [gameId],
        account: address,
      });
      const hash = await walletClient.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash });
    },
    [requireClients]
  );

  return {
    createGame,
    joinGame,
    commitAndConfirmBoard,
    revealAndConfirmBoard,
    fireAndResolve,
    claimTimeout,
  };
}
