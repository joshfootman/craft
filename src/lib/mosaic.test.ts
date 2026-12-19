import { describe, expect, it } from "vitest";
import { packMosaic, type Placement } from "./mosaic";
import type { Tile } from "./tiles";

function render(placements: Placement[], columns: number): string[] {
  const height = Math.max(...placements.map((p) => p.row + p.rows));
  const rows = Array.from({ length: height }, () => Array<string>(columns).fill("."));
  placements.forEach((p, i) => {
    for (let r = p.row; r < p.row + p.rows; r++)
      for (let c = p.col; c < p.col + p.cols; c++) rows[r]![c] = String.fromCharCode(97 + i);
  });
  return rows.map((r) => r.join(""));
}

describe("packMosaic", () => {
  it("packs tiles that already fill the grid unchanged", () => {
    expect(render(packMosaic(["wide", "sm", "sm"], 8), 8)).toEqual(["aaaabbcc", "aaaabbcc"]);
  });

  it("keeps a small tile small instead of stretching it to fill a row", () => {
    const tiles: Tile[] = ["sm", "wide", "wide", "wide", "wide", "lg"];
    expect(render(packMosaic(tiles, 8), 8)).toEqual([
      "aabbbbbb",
      "aabbbbbb",
      "ccccdddd",
      "ccccdddd",
      "eeeeefff",
      "eeeeefff",
      "eeeeefff",
    ]);
  });

  it("keeps a large tile large rather than shrinking it to a small square", () => {
    expect(render(packMosaic(["lg", "wide", "lg"], 8), 8)).toEqual([
      "aaaabbbb",
      "aaaabbbb",
      "aaaacccc",
      "aaaacccc",
      "aaaacccc",
    ]);
  });

  it("centres a lone tile at half width keeping its shape", () => {
    expect(packMosaic(["lg"], 8)).toEqual([{ col: 2, row: 0, cols: 4, rows: 4 }]);
    expect(packMosaic(["wide"], 8)).toEqual([{ col: 0, row: 0, cols: 8, rows: 4 }]);
    expect(packMosaic(["wide"], 4)).toEqual([{ col: 0, row: 0, cols: 4, rows: 2 }]);
  });

  it("leaves no holes for any mix of up to five tiles", () => {
    const kinds: Tile[] = ["sm", "wide", "tall", "lg"];
    const sequences: Tile[][] = [[]];
    for (let n = 0; n < 5; n++)
      for (const seq of sequences.splice(0)) for (const k of kinds) sequences.push([...seq, k]);
    for (const columns of [4, 8]) {
      for (const seq of sequences) {
        const grid = render(packMosaic(seq, columns), columns);
        if (seq.length > 1) {
          expect(grid.join("\n"), `${seq.join(",")} @${columns}`).not.toContain(".");
        }
      }
    }
  });
});
