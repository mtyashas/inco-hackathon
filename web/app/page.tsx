"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAccount } from "wagmi";
import { WalletConnect } from "@/components/WalletConnect";
import { useDarkWatersGame } from "@/hooks/useDarkWatersGame";

export default function LobbyPage() {
  const { isConnected } = useAccount();
  const { createGame, joinGame } = useDarkWatersGame();
  const router = useRouter();
  const [joinId, setJoinId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    setBusy(true);
    setError(null);
    try {
      const gameId = await createGame();
      router.push(`/game/${gameId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create game");
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async () => {
    if (!joinId) return;
    setBusy(true);
    setError(null);
    try {
      const gameId = BigInt(joinId);
      await joinGame(gameId);
      router.push(`/game/${gameId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to join game");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 px-4">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight text-cyan-300">Dark Waters</h1>
        <p className="mt-1 text-sm text-slate-400">
          Encrypted onchain Battleship, powered by Inco Lightning.
        </p>
      </div>

      <WalletConnect />

      {isConnected && (
        <div className="flex w-full flex-col gap-4">
          <button
            onClick={handleCreate}
            disabled={busy}
            className="w-full rounded bg-cyan-600 py-2 font-medium text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {busy ? "Working..." : "Create New Game"}
          </button>

          <div className="flex items-center gap-2 text-xs uppercase text-slate-500">
            <div className="h-px flex-1 bg-slate-800" />
            or join
            <div className="h-px flex-1 bg-slate-800" />
          </div>

          <div className="flex gap-2">
            <input
              value={joinId}
              onChange={(e) => setJoinId(e.target.value)}
              placeholder="Game ID"
              className="flex-1 rounded border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:border-cyan-500"
            />
            <button
              onClick={handleJoin}
              disabled={busy || !joinId}
              className="rounded border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-50"
            >
              Join
            </button>
          </div>

          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
      )}
    </main>
  );
}
