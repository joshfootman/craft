/** Fraction of the study frame, [0, 0] top-left to [1, 1] bottom-right. */
export type Point = readonly [x: number, y: number];

export type Step =
  | { wait: number }
  | { move: Point; over?: number }
  | { hover: string; over?: number }
  | { click: string }
  | { clickAt: Point }
  | { drag: readonly [from: Point, to: Point]; over?: number }
  | { key: string }
  | { scroll: number; over?: number }
  | { reload: true };

export type Capture = {
  steps: readonly Step[];
  /**
   * The study fills the page edge to edge. It is recorded whole and shown
   * cropped to fill its tile. Otherwise the recording is framed on the study's
   * visible content and shown whole on the study's background.
   */
  fullBleed?: boolean;
  /** CSS-pixel size of the study frame while recording. Defaults by tile for full-bleed studies, a desktop frame otherwise. */
  viewport?: { width: number; height: number };
  /** Milliseconds into the recording to take the poster frame from. Defaults to the last frame. */
  poster?: number;
  /** Show a synthetic pointer. Defaults to true when any step moves the pointer. */
  cursor?: boolean;
};
