"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { useAccount, usePublicClient, useReadContract } from "wagmi";
import { WalletConnect } from "@/components/WalletConnect";
import { GameStatus } from "@/components/GameStatus";
import { Board } from "@/components/Board";
import type { CellState } from "@/components/Cell";
import { useDarkWatersGame } from "@/hooks/useDarkWatersGame";
import { darkWatersAbi, DARK_WATERS_ADDRESS, GRID_SIZE, SHIP_CELLS } from "@/lib/contract";
import { bitIndex, bitmapToSet, randomPlacement, setToBitmap } from "@/lib/board";
import { saveOwnBoard, loadOwnBoard } from "@/lib/storage";

type ShotMap = Map<number, "hit" | "miss">;

export default function GamePage() {
  const { id } = useParams<{ id: string }>();
  const gameId = useMemo(() => BigInt(id), [id]);
  const { address } = useAccount();
  const publicClient = usePublicClient();
  const { commitAndConfirmBoard, revealAndConfirmBoard, fireAndResolve, claimTimeout } =
    useDarkWatersGame();

  const [placement, setPlacement] = useState<Set<number>>(new Set());
  const [myShotsOnOpponent, setMyShotsOnOpponent] = useState<ShotMap>(new Map());
  const [opponentShotsOnMe, setOpponentShotsOnMe] = useState<ShotMap>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { data: game, refetch: refetchGame } = useReadContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "games",
    args: [gameId],
  });
  type Addr = `0x${string}`;
  const [player1, player2, turn, winner, phase] =
    (game as readonly [Addr, Addr, Addr, Addr, number, bigint]) ?? [];

  const opponent =
    address && player1 && address.toLowerCase() === player1.toLowerCase() ? player2 : player1;

  const { data: myCommitted, refetch: refetchCommitted } = useReadContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "boardCommitted",
    args: [gameId, address ?? "0x0"],
    query: { enabled: !!address },
  });
  const { data: myConfirmed, refetch: refetchConfirmed } = useReadContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "boardConfirmed",
    args: [gameId, address ?? "0x0"],
    query: { enabled: !!address },
  });
  const { data: myHits, refetch: refetchMyHits } = useReadContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "hitsTaken",
    args: [gameId, address ?? "0x0"],
    query: { enabled: !!address },
  });
  const { data: opponentHits, refetch: refetchOpponentHits } = useReadContract({
    address: DARK_WATERS_ADDRESS,
    abi: darkWatersAbi,
    functionName: "hitsTaken",
    args: [gameId, opponent ?? "0x0"],
    query: { enabled: !!opponent },
  });

  const refetchAll = useCallback(() => {
    refetchGame();
    refetchCommitted();
    refetchConfirmed();
    refetchMyHits();
    refetchOpponentHits();
  }, [refetchGame, refetchCommitted, refetchConfirmed, refetchMyHits, refetchOpponentHits]);

  // Restore own placed board from local storage (contract never stores plaintext).
  // localStorage is only reachable client-side, so this has to be an effect, not
  // a useState lazy initializer (which would also run during SSR).
  useEffect(() => {
    const saved = loadOwnBoard(id);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from localStorage, not a derived-state loop
    if (saved !== null) setPlacement(bitmapToSet(saved));
  }, [id]);

  // Reconstruct shot history from past events (covers page reloads).
  useEffect(() => {
    if (!publicClient || !address) return;
    (async () => {
      const logs = await publicClient.getContractEvents({
        address: DARK_WATERS_ADDRESS,
        abi: darkWatersAbi,
        eventName: "ShotResolved",
        args: { gameId },
        fromBlock: "earliest",
      });
      const mine: ShotMap = new Map();
      const theirs: ShotMap = new Map();
      for (const log of logs) {
        const { attacker, x, y, hit } = log.args as {
          attacker: string;
          x: number;
          y: number;
          hit: boolean;
        };
        const idx = bitIndex(x, y);
        if (attacker.toLowerCase() === address.toLowerCase()) {
          mine.set(idx, hit ? "hit" : "miss");
        } else {
          theirs.set(idx, hit ? "hit" : "miss");
        }
      }
      setMyShotsOnOpponent(mine);
      setOpponentShotsOnMe(theirs);
    })();
  }, [publicClient, address, gameId]);

  const togglePlacementCell = (i: number) => {
    setPlacement((prev) => {
      const next = new Set(prev);
      if (next.has(i)) {
        next.delete(i);
      } else {
        next.add(i);
      }
      return next;
    });
  };

  const handleRandomize = () => setPlacement(randomPlacement());

  const handleCommit = async () => {
    if (placement.size !== SHIP_CELLS) {
      setError(`Place exactly ${SHIP_CELLS} ship cells (currently ${placement.size})`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const bitmap = setToBitmap(placement);
      saveOwnBoard(id, bitmap);
      await commitAndConfirmBoard(gameId, bitmap);
      await refetchAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to commit board");
    } finally {
      setBusy(false);
    }
  };

  const handleRetryConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await revealAndConfirmBoard(gameId);
      await refetchAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to confirm board");
    } finally {
      setBusy(false);
    }
  };

  const handleFire = async (i: number) => {
    if (myShotsOnOpponent.has(i)) return;
    setBusy(true);
    setError(null);
    try {
      const x = i % GRID_SIZE;
      const y = Math.floor(i / GRID_SIZE);
      const hit = await fireAndResolve(gameId, x, y);
      setMyShotsOnOpponent((prev) => new Map(prev).set(i, hit ? "hit" : "miss"));
      await refetchAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to fire");
    } finally {
      setBusy(false);
    }
  };

  const handleClaimTimeout = async () => {
    setBusy(true);
    setError(null);
    try {
      await claimTimeout(gameId);
      await refetchAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to claim timeout");
    } finally {
      setBusy(false);
    }
  };

  if (!address) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 px-4">
        <WalletConnect />
      </main>
    );
  }

  const myOwnBoardCells: CellState[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => {
    if (opponentShotsOnMe.has(i)) return opponentShotsOnMe.get(i) === "hit" ? "hit" : "miss";
    if (placement.has(i)) return "ship";
    return "empty";
  });

  const opponentBoardCells: CellState[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) => {
    if (myShotsOnOpponent.has(i)) return myShotsOnOpponent.get(i) === "hit" ? "hit" : "miss";
    return "empty";
  });

  const placementBoardCells: CellState[] = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, i) =>
    placement.has(i) ? "ship" : "empty"
  );

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-cyan-300">Game #{id}</h1>
          {phase === 0 && (
            <p className="text-xs text-slate-500">
              Share this game ID with your opponent so they can join.
            </p>
          )}
        </div>
        <WalletConnect />
      </div>

      {game && (
        <GameStatus
          phase={phase}
          turn={turn}
          myAddress={address}
          winner={winner}
          myHits={Number(myHits ?? 0)}
          opponentHits={Number(opponentHits ?? 0)}
        />
      )}

      {error && <p className="text-sm text-red-400">{error}</p>}

      {phase === 1 && !myCommitted && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-slate-400">
            Place your ships: sizes 2, 3, 4 ({SHIP_CELLS} cells total). Click cells to toggle.
          </p>
          <Board cellStates={placementBoardCells} onCellClick={togglePlacementCell} disabled={busy} />
          <div className="flex gap-3">
            <button
              onClick={handleRandomize}
              disabled={busy}
              className="rounded border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-50"
            >
              Randomize
            </button>
            <button
              onClick={handleCommit}
              disabled={busy || placement.size !== SHIP_CELLS}
              className="flex-1 rounded bg-cyan-600 py-2 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {busy ? "Committing..." : "Commit & Confirm Board"}
            </button>
          </div>
        </div>
      )}

      {phase === 1 && myCommitted && !myConfirmed && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-slate-400">
            Board committed but not yet confirmed (likely an interrupted reveal step).
          </p>
          <button
            onClick={handleRetryConfirm}
            disabled={busy}
            className="w-full rounded bg-cyan-600 py-2 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {busy ? "Confirming..." : "Retry Confirm"}
          </button>
        </div>
      )}

      {phase === 1 && myConfirmed && (
        <p className="text-sm text-slate-400">Board confirmed — waiting on opponent.</p>
      )}

      {(phase === 2 || phase === 3) && (
        <div className="grid gap-6 sm:grid-cols-2">
          <Board cellStates={myOwnBoardCells} label="Your fleet" />
          <Board
            cellStates={opponentBoardCells}
            label="Enemy waters"
            onCellClick={phase === 2 ? handleFire : undefined}
            disabled={busy}
          />
        </div>
      )}

      {(phase === 1 || phase === 2) && (
        <button
          onClick={handleClaimTimeout}
          disabled={busy}
          className="self-start text-xs text-slate-500 underline hover:text-slate-300 disabled:opacity-50"
        >
          Claim win by timeout (opponent stalled)
        </button>
      )}
    </main>
  );
}
