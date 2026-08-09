"use client";

import { Cell, type CellState } from "./Cell";
import { GRID_SIZE } from "@/lib/contract";

export function Board({
  cellStates,
  onCellClick,
  disabled,
  label,
}: {
  cellStates: CellState[];
  onCellClick?: (index: number) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      {label && (
        <span className="text-xs uppercase tracking-wide text-slate-400">
          {label}
        </span>
      )}
      <div
        className="grid gap-px bg-slate-800"
        style={{ gridTemplateColumns: `repeat(${GRID_SIZE}, minmax(0, 1fr))` }}
      >
        {cellStates.map((state, i) => (
          <Cell
            key={i}
            state={state}
            disabled={disabled}
            onClick={onCellClick ? () => onCellClick(i) : undefined}
          />
        ))}
      </div>
    </div>
  );
}
