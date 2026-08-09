import { GRID_SIZE, SHIP_SIZES } from "./contract";

export function bitIndex(x: number, y: number) {
  return y * GRID_SIZE + x;
}

export function bitmapToSet(bitmap: bigint): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < GRID_SIZE * GRID_SIZE; i++) {
    if ((bitmap & (1n << BigInt(i))) !== 0n) set.add(i);
  }
  return set;
}

export function setToBitmap(cells: Set<number>): bigint {
  let bitmap = 0n;
  for (const i of cells) bitmap |= 1n << BigInt(i);
  return bitmap;
}

/** Cells a ship of `size` would occupy starting at (x,y), horizontal or vertical. */
export function shipCells(
  x: number,
  y: number,
  size: number,
  horizontal: boolean
): number[] | null {
  const cells: number[] = [];
  for (let i = 0; i < size; i++) {
    const cx = horizontal ? x + i : x;
    const cy = horizontal ? y : y + i;
    if (cx >= GRID_SIZE || cy >= GRID_SIZE) return null;
    cells.push(bitIndex(cx, cy));
  }
  return cells;
}

/** Random valid placement of all ships in SHIP_SIZES, no overlaps. */
export function randomPlacement(): Set<number> {
  const occupied = new Set<number>();
  for (const size of SHIP_SIZES) {
    let placed = false;
    while (!placed) {
      const x = Math.floor(Math.random() * GRID_SIZE);
      const y = Math.floor(Math.random() * GRID_SIZE);
      const horizontal = Math.random() < 0.5;
      const cells = shipCells(x, y, size, horizontal);
      if (!cells) continue;
      if (cells.some((c) => occupied.has(c))) continue;
      cells.forEach((c) => occupied.add(c));
      placed = true;
    }
  }
  return occupied;
}
