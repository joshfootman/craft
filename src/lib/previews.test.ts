import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PREVIEW_BUDGET_KB as BUDGET_KB } from "./tiles";

const STUDIES = join(process.cwd(), "src/pages/studies");

const captured = readdirSync(STUDIES).filter((id) => existsSync(join(STUDIES, id, "_capture.ts")));

describe("study previews", () => {
  it.each(captured)("%s has a recorded preview", (id) => {
    for (const file of ["preview.mp4", "preview.jpg", "preview.json"]) {
      expect(existsSync(join(STUDIES, id, file)), file).toBe(true);
    }
  });

  it.each(captured)(`%s preview is under ${BUDGET_KB} KB`, (id) => {
    expect(statSync(join(STUDIES, id, "preview.mp4")).size / 1024).toBeLessThan(BUDGET_KB);
  });
});
