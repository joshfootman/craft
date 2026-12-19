import { TILES, type Tile } from "~/lib/tiles";

export type Placement = { col: number; row: number; cols: number; rows: number };

const SHRINK: Record<Tile, Tile> = { lg: "wide", wide: "sm", tall: "sm", sm: "sm" };

/**
 * Packs tiles into a grid `columns` wide with no holes. Tiles keep their order
 * and are placed at the first free spot that fits (CSS `grid-auto-flow: dense`).
 * Each hole is closed by growing a neighbouring tile into it. When no neighbour
 * can grow, the last tile larger than `sm` shrinks a step and packing restarts.
 */
export function packMosaic(tiles: readonly Tile[], columns: number): Placement[] {
  if (tiles.length === 1) return [placeAlone(tiles[0]!, columns)];
  const sizes = [...tiles];
  for (;;) {
    const placements = tryPack(sizes, columns);
    if (placements) return placements;
    const i = sizes.findLastIndex((t) => t !== "sm");
    sizes[i] = SHRINK[sizes[i]!];
  }
}

function tryPack(tiles: readonly Tile[], columns: number): Placement[] | undefined {
  const grid: (number | undefined)[][] = [];
  const placements: Placement[] = [];
  const at = (r: number, c: number) => (c < 0 || c >= columns ? undefined : grid[r]?.[c]);
  const isFree = (p: Placement) => {
    if (p.col < 0 || p.row < 0 || p.col + p.cols > columns) return false;
    for (let r = p.row; r < p.row + p.rows; r++)
      for (let c = p.col; c < p.col + p.cols; c++) if (at(r, c) !== undefined) return false;
    return true;
  };
  const claim = (i: number, p: Placement) => {
    for (let r = p.row; r < p.row + p.rows; r++) {
      grid[r] ??= Array.from({ length: columns });
      for (let c = p.col; c < p.col + p.cols; c++) grid[r]![c] = i;
    }
  };

  tiles.forEach((tile, i) => {
    const cols = Math.min(TILES[tile].cols, columns);
    const { rows } = TILES[tile];
    for (let row = 0; ; row++) {
      for (let col = 0; col < columns; col++) {
        const p = { col, row, cols, rows };
        if (isFree(p)) {
          placements[i] = p;
          claim(i, p);
          return;
        }
      }
    }
  });

  const height = grid.length;
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < columns; c++) {
      if (at(r, c) !== undefined) continue;
      const grown = [at(r, c - 1), at(r - 1, c), at(r, c + 1), at(r + 1, c)]
        .filter((i): i is number => i !== undefined)
        .map((i) => ({ i, p: placements[i]! }))
        .map(({ i, p }) => ({ i, strip: stripToward(p, r, c) }))
        .find(({ strip }) => isFree(strip));
      if (!grown) return undefined;
      const p = placements[grown.i]!;
      const { strip } = grown;
      const col = Math.min(p.col, strip.col);
      const row = Math.min(p.row, strip.row);
      const next = {
        col,
        row,
        cols: Math.max(p.col + p.cols, strip.col + strip.cols) - col,
        rows: Math.max(p.row + p.rows, strip.row + strip.rows) - row,
      };
      placements[grown.i] = next;
      claim(grown.i, next);
    }
  }

  return placements;
}

/** The one-cell-thick strip a tile would add to reach cell (r, c). */
function stripToward(p: Placement, r: number, c: number): Placement {
  if (c === p.col + p.cols || c === p.col - 1) return { col: c, row: p.row, cols: 1, rows: p.rows };
  return { col: p.col, row: r, cols: p.cols, rows: 1 };
}

/**
 * A tile alone in its group is scaled up to half the grid width (full width
 * for `wide`) keeping its shape, and centred, instead of being stretched.
 */
function placeAlone(tile: Tile, columns: number): Placement {
  const { cols, rows } = TILES[tile];
  const width = cols > rows ? columns : columns / 2;
  const scale = width / cols;
  return {
    col: Math.floor((columns - width) / 2),
    row: 0,
    cols: width,
    rows: Math.round(rows * scale),
  };
}
