"use client";

const PHASE_LABEL = ["Waiting for opponent", "Placing ships", "Playing", "Finished"];

export function GameStatus({
  phase,
  turn,
  myAddress,
  winner,
  myHits,
  opponentHits,
}: {
  phase: number;
  turn?: string;
  myAddress?: string;
  winner?: string;
  myHits: number;
  opponentHits: number;
}) {
  const isMyTurn = turn && myAddress && turn.toLowerCase() === myAddress.toLowerCase();
  const won = winner && myAddress && winner.toLowerCase() === myAddress.toLowerCase();

  return (
    <div className="flex flex-col gap-1 rounded border border-slate-800 bg-slate-900/60 px-4 py-3 text-sm">
      <span className="text-slate-300">
        Phase: <span className="font-semibold text-cyan-300">{PHASE_LABEL[phase] ?? "Unknown"}</span>
      </span>
      {phase === 2 && (
        <span className="text-slate-300">
          {isMyTurn ? "Your turn to fire" : "Waiting on opponent's shot"}
        </span>
      )}
      {phase === 3 && winner && (
        <span className={won ? "font-semibold text-emerald-400" : "font-semibold text-red-400"}>
          {won ? "You won!" : "You lost."}
        </span>
      )}
      <span className="text-xs text-slate-500">
        Your hits landed: {opponentHits}/9 · Hits taken: {myHits}/9
      </span>
    </div>
  );
}
