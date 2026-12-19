import { TILES, type Tile } from "~/lib/tiles";

export type Placement = { col: number; row: number; cols: number; rows: number };

const SHRINK: Record<Tile, Tile> = { lg: "wide", wide: "sm", tall: "sm", sm: "sm" };

/** Most a tile's shape may stray from its own: 1.5x wider or taller. */
const MAX_ASPECT_DRIFT = Math.log(1.5) + 1e-9;
/** Search steps before settling for the best layout found so far. */
const SEARCH_BUDGET = 50_000;

/**
 * Packs tiles into a grid `columns` wide with no holes, keeping each tile close
 * to its own shape: a small square button never becomes a wide strip. Searches
 * every way to fill the grid top-left first, choosing for each next cell a tile
 * and a size, and keeps the layout that changes shapes, sizes and order least.
 * Falls back to stretching tiles when no such layout exists.
 */
export function packMosaic(tiles: readonly Tile[], columns: number): Placement[] {
  if (tiles.length === 1) return [placeAlone(tiles[0]!, columns)];
  return search(tiles, columns) ?? stretchPack(tiles, columns);
}

type Shape = { cols: number; rows: number; cost: number };

/** Sizes a tile may take in `columns`, cheapest first. */
function shapesOf(tile: Tile, columns: number): Shape[] {
  const own = TILES[tile];
  const aspect = own.cols / own.rows;
  const area = own.cols * own.rows;
  const shapes: Shape[] = [];
  for (let cols = 2; cols <= columns; cols++) {
    for (let rows = 2; rows <= 8; rows++) {
      const drift = Math.abs(Math.log(cols / rows / aspect));
      const growth = Math.log((cols * rows) / area);
      if (drift > MAX_ASPECT_DRIFT || growth < Math.log(0.5) || growth > Math.log(2.5)) continue;
      // Shrinking hides detail, so it costs more than growing.
      shapes.push({ cols, rows, cost: 3 * drift + (growth < 0 ? -2.5 * growth : growth) });
    }
  }
  return shapes.sort((a, b) => a.cost - b.cost);
}

function search(tiles: readonly Tile[], columns: number): Placement[] | undefined {
  const shapes = tiles.map((t) => shapesOf(t, columns));
  const grid: boolean[][] = [];
  const placements: Placement[] = [];
  const used = tiles.map(() => false);
  let best: { cost: number; placements: Placement[] } | undefined;
  let budget = SEARCH_BUDGET;

  const free = (r: number, c: number) => !grid[r]?.[c];
  const fits = (p: Placement) => {
    if (p.col + p.cols > columns) return false;
    for (let r = p.row; r < p.row + p.rows; r++)
      for (let c = p.col; c < p.col + p.cols; c++) if (!free(r, c)) return false;
    return true;
  };
  const mark = (p: Placement, value: boolean) => {
    for (let r = p.row; r < p.row + p.rows; r++) {
      grid[r] ??= Array<boolean>(columns).fill(false);
      for (let c = p.col; c < p.col + p.cols; c++) grid[r]![c] = value;
    }
  };
  const firstFree = () => {
    for (let r = 0; ; r++) for (let c = 0; c < columns; c++) if (free(r, c)) return { r, c };
  };
  const filled = () => {
    const height = Math.max(...placements.map((p) => p.row + p.rows));
    for (let r = 0; r < height; r++) for (let c = 0; c < columns; c++) if (free(r, c)) return false;
    return true;
  };

  const step = (placed: number, cost: number) => {
    if (budget-- <= 0 || (best && cost >= best.cost)) return;
    if (placed === tiles.length) {
      if (filled()) best = { cost, placements: placements.map((p) => ({ ...p })) };
      return;
    }
    const { r, c } = firstFree();
    tiles.forEach((_, i) => {
      if (used[i]) return;
      const moved = 0.3 * Math.abs(i - placed);
      for (const shape of shapes[i]!) {
        const p = { col: c, row: r, cols: shape.cols, rows: shape.rows };
        if (!fits(p)) continue;
        used[i] = true;
        placements[i] = p;
        mark(p, true);
        step(placed + 1, cost + shape.cost + moved);
        mark(p, false);
        used[i] = false;
      }
    });
  };
  step(0, 0);
  return best?.placements;
}

/**
 * Fallback: places tiles in order at the first free spot, then closes each
 * hole by growing a neighbouring tile into it. When no neighbour can grow, the
 * last tile larger than `sm` shrinks a step and packing restarts.
 */
function stretchPack(tiles: readonly Tile[], columns: number): Placement[] {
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
