"use client";

export type CellState = "empty" | "ship" | "hit" | "miss";

const STYLES: Record<CellState, string> = {
  empty: "bg-slate-900 hover:bg-slate-800",
  ship: "bg-slate-600",
  hit: "bg-red-600",
  miss: "bg-slate-700",
};

const GLYPH: Record<CellState, string> = {
  empty: "",
  ship: "",
  hit: "×",
  miss: "·",
};

export function Cell({
  state,
  onClick,
  disabled,
}: {
  state: CellState;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || !onClick}
      className={`aspect-square w-full border border-slate-800 text-sm font-bold text-slate-100 transition-colors ${STYLES[state]} ${
        onClick && !disabled ? "cursor-pointer" : "cursor-default"
      }`}
    >
      {GLYPH[state]}
    </button>
  );
}
