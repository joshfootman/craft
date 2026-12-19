export type Tile = "sm" | "wide" | "tall" | "lg";

type TileSpec = {
  cols: number;
  rows: number;
  /** CSS-pixel study frame the preview is recorded at. */
  viewport: { width: number; height: number };
};

export const TILES: Record<Tile, TileSpec> = {
  sm: { cols: 2, rows: 2, viewport: { width: 480, height: 480 } },
  wide: { cols: 4, rows: 2, viewport: { width: 1120, height: 560 } },
  tall: { cols: 2, rows: 4, viewport: { width: 560, height: 1120 } },
  lg: { cols: 3, rows: 3, viewport: { width: 1120, height: 1120 } },
};

/** Encoded pixels per grid cell edge. */
export const PREVIEW_CELL_PX = 320;

/** Largest a preview.mp4 may be, so the repo stays light without a CDN. */
export const PREVIEW_BUDGET_KB = 1200;
