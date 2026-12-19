import { chromium, type Browser, type Page } from "@playwright/test";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PREVIEW_BUDGET_KB, PREVIEW_CELL_PX, TILES } from "../src/lib/tiles.ts";
import type { Capture, Point, Step } from "../src/types/capture.ts";
import type { Meta } from "../src/types/study.ts";

const STUDIES_DIR = resolve("src/pages/studies");
const PORT = 4398;
const FPS = 30;
const CRF = 20;
const MAX_CRF = 26;
const MIN_FRAME_WIDTH = 800;
const COMPONENT_FRAME = { width: 1280, height: 800 };
const FRAME_SELECTOR = '[class~="@container"]';

const CAPTURE_CSS = `
  astro-dev-toolbar, [data-capture-hidden] { display: none !important; }
  * { scrollbar-width: none !important; }
`;

type Study = { id: string; meta: Meta; capture: Capture };
type Box = { x: number; y: number; width: number; height: number };
type Frame = { ts: number; data: Buffer };
/** Where to shoot and on what, found by a first, low-resolution pass. */
type Framing = {
  /** The study frame inset past its edges, in CSS pixels. Outside it is the app. */
  inner: Box;
  /** Region of tile aspect to show, in CSS pixels. May extend past `inner`. */
  crop: Box;
  /** Study background as rrggbb, used to fill the crop past `inner`. */
  background: string;
};

async function loadStudies(filters: string[]): Promise<Study[]> {
  const studies: Study[] = [];
  for (const id of readdirSync(STUDIES_DIR).sort()) {
    const capturePath = join(STUDIES_DIR, id, "_capture.ts");
    if (!existsSync(capturePath)) continue;
    if (filters.length > 0 && !filters.some((f) => id.startsWith(f))) continue;
    const { meta } = (await import(join(STUDIES_DIR, id, "_meta.ts"))) as { meta: Meta };
    const { capture } = (await import(capturePath)) as { capture: Capture };
    studies.push({ id, meta, capture });
  }
  return studies;
}

async function startServer(): Promise<{ url: string; stop: () => void }> {
  const external = process.env.CAPTURE_URL;
  if (external) return { url: external, stop: () => {} };

  const url = `http://localhost:${PORT}`;
  const server = spawn("node_modules/.bin/astro", ["dev", "--port", String(PORT)], {
    stdio: "ignore",
  });
  for (let i = 0; i < 120; i++) {
    try {
      await fetch(url);
      return { url, stop: () => server.kill() };
    } catch {
      await sleep(500);
    }
  }
  server.kill();
  throw new Error(`dev server did not start on ${url}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

async function frameBox(page: Page): Promise<Box> {
  await page.locator(FRAME_SELECTOR).first().waitFor();
  return page
    .locator(FRAME_SELECTOR)
    .first()
    .evaluate((el) => {
      const frame = el.getBoundingClientRect();
      const view = el.closest(".overflow-auto")!.getBoundingClientRect();
      const x = Math.max(frame.left, view.left);
      const y = Math.max(frame.top, view.top);
      return {
        x,
        y,
        width: Math.min(frame.right, view.right) - x,
        height: Math.min(frame.bottom, view.bottom) - y,
      };
    });
}

/**
 * Sizes the viewport so the study frame is `want` tall and at least
 * MIN_FRAME_WIDTH wide (narrower viewports switch the shell to its mobile
 * layout), then returns the centred `want`-sized region of the frame.
 */
async function fitFrame(page: Page, want: { width: number; height: number }): Promise<Box> {
  const frameWidth = Math.max(want.width, MIN_FRAME_WIDTH);
  for (let i = 0; i < 4; i++) {
    const box = await frameBox(page);
    const dw = frameWidth - Math.round(box.width);
    const dh = want.height - Math.round(box.height);
    if (dw === 0 && dh === 0) {
      return { ...box, x: box.x + (frameWidth - want.width) / 2, width: want.width };
    }
    const vp = page.viewportSize()!;
    await page.setViewportSize({ width: vp.width + dw, height: vp.height + dh });
    await sleep(200);
  }
  throw new Error(`could not size study frame to ${frameWidth}x${want.height}`);
}

/** The region of tile aspect `aspect` centred on `content`, with a margin around it. */
function frameOnContent(content: Box, aspect: number): Box {
  const pad = Math.max(16, 0.12 * Math.max(content.width, content.height));
  let width = content.width + 2 * pad;
  let height = content.height + 2 * pad;
  if (width / height < aspect) width = height * aspect;
  else height = width / aspect;
  return {
    x: content.x + content.width / 2 - width / 2,
    y: content.y + content.height / 2 - height / 2,
    width,
    height,
  };
}

/** The largest region of tile aspect `aspect` centred in `frame`. */
function coverFrame(frame: Box, aspect: number): Box {
  const width = Math.min(frame.width, frame.height * aspect);
  const height = width / aspect;
  return {
    x: frame.x + (frame.width - width) / 2,
    y: frame.y + (frame.height - height) / 2,
    width,
    height,
  };
}

async function runSteps(page: Page, box: Box, steps: readonly Step[]) {
  let pos = { x: box.x + box.width / 2, y: box.y + box.height * 1.2 };
  const toPx = ([fx, fy]: Point) => ({ x: box.x + fx * box.width, y: box.y + fy * box.height });

  async function moveTo(to: { x: number; y: number }, over = 700) {
    const from = pos;
    const n = Math.max(1, Math.round(over / 16));
    for (let i = 1; i <= n; i++) {
      const t = easeInOut(i / n);
      await page.mouse.move(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
      await sleep(16);
    }
    pos = to;
  }

  async function centerOf(selector: string) {
    const inFrame = page.locator(FRAME_SELECTOR).first().locator(selector).first();
    const target = (await inFrame.count()) > 0 ? inFrame : page.locator(selector).first();
    const b = await target.boundingBox();
    if (!b) throw new Error(`selector not visible: ${selector}`);
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }

  for (const step of steps) {
    if ("wait" in step) await sleep(step.wait);
    else if ("move" in step) await moveTo(toPx(step.move), step.over);
    else if ("hover" in step) await moveTo(await centerOf(step.hover), step.over);
    else if ("click" in step || "clickAt" in step) {
      const target = "click" in step ? await centerOf(step.click) : toPx(step.clickAt);
      await moveTo(target);
      await page.mouse.down();
      await sleep(60);
      await page.mouse.up();
    } else if ("drag" in step) {
      await moveTo(toPx(step.drag[0]));
      await page.mouse.down();
      await moveTo(toPx(step.drag[1]), step.over ?? 900);
      await page.mouse.up();
    } else if ("key" in step) {
      await page.keyboard.press(step.key);
    } else if ("scroll" in step) {
      await page.mouse.move(pos.x, Math.min(pos.y, box.y + box.height / 2));
      const over = step.over ?? 1500;
      const n = Math.max(1, Math.round(over / 16));
      let done = 0;
      for (let i = 1; i <= n; i++) {
        const next = step.scroll * easeInOut(i / n);
        await page.mouse.wheel(0, next - done);
        done = next;
        await sleep(16);
      }
    } else if ("reload" in step) {
      await page.reload({ waitUntil: "load" });
    }
  }
}

/** Opens the study with its frame sized for recording, ready to reload and run. */
async function open(browser: Browser, url: string, study: Study) {
  const tile = TILES[study.meta.tile];
  const fullBleed = study.capture.fullBleed ?? false;
  const want = study.capture.viewport ?? (fullBleed ? tile.viewport : COMPONENT_FRAME);
  const context = await browser.newContext({
    viewport: { width: Math.max(want.width, MIN_FRAME_WIDTH) + 256, height: want.height + 45 },
    reducedMotion: "no-preference",
  });
  await context.addInitScript((css) => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
      // Note when the study first paints, so the clip skips the reload's blank page.
      const w = window as unknown as { __capturePaintedAt?: number };
      const first = () => {
        const frame = document.querySelector('[class~="@container"]');
        const painted = [...(frame?.querySelectorAll("*") ?? [])].some(
          (el) => el.getBoundingClientRect().width > 0,
        );
        if (!painted) return requestAnimationFrame(first);
        w.__capturePaintedAt = Date.now() / 1000;
      };
      requestAnimationFrame(first);
    });
  }, CAPTURE_CSS);
  const page = await context.newPage();
  await page.goto(`${url}/studies/${study.id}`, { waitUntil: "load" });
  const box = await fitFrame(page, want);
  const cdp = await context.newCDPSession(page);
  return { context, page, box, cdp };
}

/**
 * Reloads the study, runs its steps while `shoot` collects frames, and returns
 * the frames from when the study first painted.
 */
async function perform(
  study: Study,
  page: Page,
  box: Box,
  shoot: (frames: Frame[], done: () => boolean) => Promise<void>,
): Promise<{ frames: Frame[]; end: number }> {
  const frames: Frame[] = [];
  let finished = false;
  const shooting = shoot(frames, () => finished);
  await page.reload({ waitUntil: "load" });
  await runSteps(page, box, study.capture.steps);
  const end = Date.now() / 1000;
  finished = true;
  await shooting;
  const paintedAt = await page.evaluate(
    () => (window as unknown as { __capturePaintedAt?: number }).__capturePaintedAt,
  );
  if (paintedAt === undefined) throw new Error(`${study.id}: the study never painted`);
  frames.sort((a, b) => a.ts - b.ts);
  frames.splice(
    0,
    Math.max(
      0,
      frames.findLastIndex((f) => f.ts <= paintedAt),
    ),
  );
  return { frames, end };
}

/** Writes frames and an ffconcat list timing them; returns the list's path. */
function writeFrames(dir: string, frames: Frame[], end: number): string {
  const lines = ["ffconcat version 1.0"];
  frames.forEach((f, i) => {
    const name = `f${String(i).padStart(5, "0")}.jpg`;
    writeFileSync(join(dir, name), f.data);
    const next = frames[i + 1]?.ts ?? end;
    lines.push(`file ${name}`, `duration ${Math.max(next - f.ts, 0.001).toFixed(4)}`);
  });
  lines.push(`file f${String(frames.length - 1).padStart(5, "0")}.jpg`);
  writeFileSync(join(dir, "list.txt"), lines.join("\n"));
  return join(dir, "list.txt");
}

/**
 * First pass: a 1x screencast of the whole page, to find the study frame, its
 * background, and where its content paints over the whole run.
 */
async function locate(
  browser: Browser,
  url: string,
  study: Study,
): Promise<{ framing: Framing; frames: Frame[]; end: number }> {
  const tile = TILES[study.meta.tile];
  const { context, page, box, cdp } = await open(browser, url, study);
  const { frames, end } = await perform(study, page, box, async (frames, done) => {
    cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      if (done()) return;
      frames.push({
        ts: metadata.timestamp ?? Date.now() / 1000,
        data: Buffer.from(data, "base64"),
      });
      cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "png" });
  });
  await cdp.send("Page.stopScreencast");
  await context.close();
  if (frames.length < 2) throw new Error(`${study.id}: only ${frames.length} frames captured`);

  // Inset past the frame's edges: the shell's header border sits on its top row.
  const inner = { x: box.x + 2, y: box.y + 2, width: box.width - 4, height: box.height - 4 };
  const aspect = tile.cols / tile.rows;
  if (study.capture.fullBleed)
    return {
      framing: { inner, crop: coverFrame(inner, aspect), background: "000000" },
      frames,
      end,
    };

  const dir = mkdtempSync(join(tmpdir(), `locate-${study.id}-`));
  try {
    const list = writeFrames(dir, frames, end);
    const last = join(dir, `f${String(frames.length - 1).padStart(5, "0")}.jpg`);
    const r = (v: number) => Math.round(v);
    const background = pixel(last, r(inner.x) + 4, r(inner.y) + 4);
    const painted = pixelBounds(
      ["-f", "concat", "-safe", "0", "-i", list],
      `crop=${r(inner.width)}:${r(inner.height)}:${r(inner.x)}:${r(inner.y)}`,
      background,
      inner,
    );
    if (!painted) throw new Error(`${study.id}: nothing paints in the study frame`);
    const content = { ...painted, x: r(inner.x) + painted.x, y: r(inner.y) + painted.y };
    return { framing: { inner, crop: frameOnContent(content, aspect), background }, frames, end };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

/**
 * Second pass: screenshots of just the part of the crop inside the frame,
 * rendered at the scale of the final video so nothing is upscaled.
 */
async function shoot(browser: Browser, url: string, study: Study, framing: Framing, outW: number) {
  const { context, page, box, cdp } = await open(browser, url, study);
  const clip = intersect(framing.crop, framing.inner)!;
  const scale = outW / framing.crop.width;
  const { frames, end } = await perform(study, page, box, async (frames, done) => {
    while (!done()) {
      const ts = Date.now() / 1000;
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 95,
        clip: { ...clip, scale },
        optimizeForSpeed: true,
      });
      frames.push({ ts, data: Buffer.from(data, "base64") });
    }
  });
  await context.close();
  return { frames, end, clip, scale };
}

const ffmpeg = (args: string[]) => execFileSync("ffmpeg", ["-loglevel", "error", "-y", ...args]);

function pixel(file: string, x: number, y: number): string {
  const [r, g, b] = execFileSync("ffmpeg", [
    "-loglevel",
    "error",
    "-i",
    file,
    "-vf",
    `crop=4:4:${x}:${y},scale=1:1`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-",
  ]);
  return [r, g, b].map((v) => v!.toString(16).padStart(2, "0")).join("");
}

/**
 * Union over every frame of the pixels that differ from `background`, in the
 * pixels of `input` after `filter`. Null when nothing differs.
 */
function pixelBounds(
  input: string[],
  filter: string,
  background: string,
  size: { width: number; height: number },
): Box | null {
  const log = spawnSync("ffmpeg", [
    ...input,
    "-filter_complex",
    `[0:v]${filter},format=rgb24,split[a][b];[b]drawbox=c=0x${background}:t=fill[bg];[a][bg]blend=all_mode=difference,format=gray,lut=y='if(gt(val,24),255,0)',bbox=min_val=128`,
    "-f",
    "null",
    "-",
  ]).stderr.toString();
  let u: { l: number; t: number; r: number; b: number } | null = null;
  for (const m of log.matchAll(/x1:(\d+) x2:(\d+) y1:(\d+) y2:(\d+)/g)) {
    const [l, r, t, b] = m.slice(1).map(Number) as [number, number, number, number];
    // A 1-3px sliver is a stray edge in a loading frame, not content.
    if (r - l < 3 || b - t < 3) continue;
    // A frame that differs almost everywhere is a page still loading, not content.
    if ((r - l) * (b - t) > 0.6 * size.width * size.height) continue;
    u = u
      ? { l: Math.min(u.l, l), t: Math.min(u.t, t), r: Math.max(u.r, r), b: Math.max(u.b, b) }
      : { l, t, r, b };
  }
  return u && { x: u.l, y: u.t, width: u.r - u.l + 1, height: u.b - u.t + 1 };
}

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Problems a viewer would notice, or an empty list. */
function validate(
  out: string,
  contain: { background: string; width: number; height: number } | null,
): string[] {
  const problems: string[] = [];
  if (contain) {
    const b = pixelBounds(["-i", out], "null", contain.background, contain);
    if (!b) problems.push("the frame is empty");
    else {
      const off = Math.max(
        Math.abs(b.x + b.width / 2 - contain.width / 2) / contain.width,
        Math.abs(b.y + b.height / 2 - contain.height / 2) / contain.height,
      );
      if (off > 0.015) problems.push(`content is ${(off * 100).toFixed(1)}% off centre`);
    }
  }
  // Largest luma change between consecutive frames: a still clip stays near 0.
  const peak = Math.max(
    0,
    ...spawnSync("ffmpeg", [
      "-i",
      out,
      "-vf",
      "tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YMAX:file=-",
      "-f",
      "null",
      "-",
    ])
      .stdout.toString()
      .matchAll(/YMAX=(\d+)/g)
      .map((m) => Number(m[1])),
  );
  if (peak < 32) problems.push("nothing moves");
  const kb = statSync(out).size / 1024;
  if (kb > PREVIEW_BUDGET_KB)
    problems.push(`${Math.round(kb)} KB is over the ${PREVIEW_BUDGET_KB} KB budget`);
  return problems;
}

async function capture(browser: Browser, url: string, study: Study): Promise<string[]> {
  const tile = TILES[study.meta.tile];
  const fullBleed = study.capture.fullBleed ?? false;
  const outW = tile.cols * PREVIEW_CELL_PX;
  const outH = tile.rows * PREVIEW_CELL_PX;
  const located = await locate(browser, url, study);
  const { crop, background } = located.framing;
  const r = Math.round;
  let frames: Frame[];
  let end: number;
  let framingFilter: string;
  let scale = 1;
  if (fullBleed) {
    // Full-bleed studies show at about 1x, so the first pass's screencast is the
    // footage; screenshotting during it would also stall scroll-driven studies.
    ({ frames, end } = located);
    framingFilter = `crop=${r(crop.width)}:${r(crop.height)}:${r(crop.x)}:${r(crop.y)},scale=${outW}:${outH}:flags=lanczos`;
  } else {
    const shot = await shoot(browser, url, study, located.framing, outW);
    ({ frames, end, scale } = shot);
    const { clip } = shot;
    // The shot covers `clip`; place it in the crop on the study background.
    framingFilter = [
      `scale=${r(clip.width * scale)}:${r(clip.height * scale)}:flags=lanczos`,
      `pad=${r(crop.width * scale)}:${r(crop.height * scale)}:${r((clip.x - crop.x) * scale)}:${r((clip.y - crop.y) * scale)}:color=0x${background}`,
      `scale=${outW}:${outH}:flags=lanczos`,
    ].join(",");
  }
  if (frames.length < 2) return [`only ${frames.length} frames captured`];
  const dir = mkdtempSync(join(tmpdir(), `capture-${study.id}-`));
  const list = writeFrames(dir, frames, end);

  const out = join(STUDIES_DIR, study.id, "preview.mp4");
  const poster = join(STUDIES_DIR, study.id, "preview.jpg");
  const duration = end - frames[0]!.ts;

  // Best quality that fits the budget: step CRF up only when the file is too big.
  for (let crf = CRF; crf <= MAX_CRF; crf += 2) {
    ffmpeg([
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      list,
      "-vf",
      `${framingFilter},fps=${FPS},format=yuv420p`,
      "-c:v",
      "libx264",
      "-preset",
      "veryslow",
      "-crf",
      String(crf),
      "-movflags",
      "+faststart",
      "-an",
      out,
    ]);
    if (statSync(out).size / 1024 <= PREVIEW_BUDGET_KB) break;
  }
  const posterArgs =
    study.capture.poster === undefined
      ? ["-sseof", "-0.1"]
      : ["-ss", (study.capture.poster / 1000).toFixed(2)];
  ffmpeg([...posterArgs, "-i", out, "-frames:v", "1", "-q:v", "2", poster]);
  writeFileSync(
    join(STUDIES_DIR, study.id, "preview.json"),
    `{ "background": "#${pixel(poster, 2, 2)}", "fit": "${fullBleed ? "cover" : "contain"}" }\n`,
  );
  rmSync(dir, { recursive: true });

  const kb = Math.round(statSync(out).size / 1024);
  console.log(
    `${study.id}: ${duration.toFixed(1)}s, ${(frames.length / duration).toFixed(0)} fps, ${scale.toFixed(2)}x, ${outW}x${outH}, ${kb} KB`,
  );
  return validate(out, fullBleed ? null : { background, width: outW, height: outH });
}

const studies = await loadStudies(process.argv.slice(2));
if (studies.length === 0) {
  console.error("no studies with a _capture.ts matched");
  process.exit(1);
}

const server = await startServer();
const browser = await chromium.launch();
const failures: string[] = [];
try {
  for (const study of studies) {
    const problems = await capture(browser, server.url, study);
    for (const problem of problems) failures.push(`${study.id}: ${problem}`);
  }
} finally {
  await browser.close();
  server.stop();
}
if (failures.length > 0) {
  console.error(`\n${failures.length} preview(s) failed validation:\n${failures.join("\n")}`);
  process.exit(1);
}
