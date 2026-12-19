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
const DSF = 2;
const CRF = 20;
const MAX_CRF = 26;
const MIN_FRAME_WIDTH = 800;
const COMPONENT_FRAME = { width: 1280, height: 800 };
const FRAME_SELECTOR = '[class~="@container"]';

const CAPTURE_CSS = `
  astro-dev-toolbar, [data-capture-hidden] { display: none !important; }
  * { scrollbar-width: none !important; }
  #capture-cursor {
    position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
    width: 22px; height: 22px; display: none; will-change: transform;
    background: url("data:image/svg+xml,${encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22"><path d="M3 2l14 9.5-6.2 1.1L14.4 20l-2.6 1.2-3.5-7.4L3 18z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    )}") no-repeat;
  }
`;

type Study = { id: string; meta: Meta; capture: Capture };
type Box = { x: number; y: number; width: number; height: number };
type Frame = { ts: number; data: Buffer };
type Recording = {
  frames: Frame[];
  end: number;
  /** Union of everything the DOM painted in the frame, in CSS pixels; null when full bleed. */
  content: Box | null;
  /** The study frame, in CSS pixels. Anything outside it is the app, not the study. */
  frame: Box;
  viewport: { width: number; height: number };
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

/**
 * Runs in the page. Every tick, unions into `window.__captureContent` the
 * clipped bounds of everything inside the study frame that paints: text,
 * media, and boxes with a background or border. Wrappers covering most of the
 * frame are page backgrounds and are skipped.
 */
const TRACK_CONTENT = `
  window.__captureContent = null;
  window.trackContent = () => {
    const frame = document.querySelector('[class~="@container"]');
    if (!frame) return;
    const f = frame.getBoundingClientRect();
    const v = (frame.closest(".overflow-auto") ?? frame).getBoundingClientRect();
    const clip = { l: Math.max(f.left, v.left), t: Math.max(f.top, v.top), r: Math.min(f.right, v.right), b: Math.min(f.bottom, v.bottom) };
    const frameArea = (clip.r - clip.l) * (clip.b - clip.t);
    let u = window.__captureContent;
    for (const el of frame.querySelectorAll("*")) {
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      // An <svg> box includes its viewBox padding; its shapes are what paints.
      if (el.tagName.toLowerCase() === "svg") continue;
      const media = /^(img|video|canvas|picture|path|circle|ellipse|line|polyline|polygon|rect|text)$/i.test(el.tagName);
      const box = cs.backgroundColor !== "rgba(0, 0, 0, 0)" || cs.backgroundImage !== "none" || parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderBottomWidth) > 0;
      if (!text && !media && !box) continue;
      // Text: the glyphs, not the element, which may be wider than its text.
      let r = el.getBoundingClientRect();
      if (text && !media && !box) {
        const range = document.createRange();
        range.selectNodeContents(el);
        r = range.getBoundingClientRect();
      }
      let l = Math.max(r.left, clip.l), t = Math.max(r.top, clip.t), rr = Math.min(r.right, clip.r), b = Math.min(r.bottom, clip.b);
      for (let a = el.parentElement; a && a !== frame; a = a.parentElement) {
        const acs = getComputedStyle(a);
        if (acs.overflowX !== "visible" || acs.overflowY !== "visible") {
          const ar = a.getBoundingClientRect();
          l = Math.max(l, ar.left); t = Math.max(t, ar.top); rr = Math.min(rr, ar.right); b = Math.min(b, ar.bottom);
        }
      }
      if (rr - l < 1 || b - t < 1) continue;
      if ((rr - l) * (b - t) > frameArea * 0.6) continue;
      u = u ? { l: Math.min(u.l, l), t: Math.min(u.t, t), r: Math.max(u.r, rr), b: Math.max(u.b, b) } : { l, t, r: rr, b };
    }
    window.__captureContent = u;
  };
`;

/**
 * The region of tile aspect `aspect` centred on `content`, padded, and no
 * smaller than `minWidth` so the encode never upscales.
 */
function frameOnContent(content: Box, aspect: number, minWidth: number): Box {
  const pad = Math.max(32, 0.18 * Math.max(content.width, content.height));
  let width = content.width + 2 * pad;
  let height = content.height + 2 * pad;
  if (width / height < aspect) width = height * aspect;
  else height = width / aspect;
  if (width < minWidth) {
    width = minWidth;
    height = width / aspect;
  }
  return {
    x: content.x + content.width / 2 - width / 2,
    y: content.y + content.height / 2 - height / 2,
    width,
    height,
  };
}

function usesPointer(steps: readonly Step[]): boolean {
  return steps.some(
    (s) => "move" in s || "hover" in s || "click" in s || "clickAt" in s || "drag" in s,
  );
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

async function record(browser: Browser, url: string, study: Study): Promise<Recording> {
  const tile = TILES[study.meta.tile];
  const fullBleed = study.capture.fullBleed ?? false;
  const want = study.capture.viewport ?? (fullBleed ? tile.viewport : COMPONENT_FRAME);
  const cursor = study.capture.cursor ?? usesPointer(study.capture.steps);

  const context = await browser.newContext({
    viewport: { width: Math.max(want.width, MIN_FRAME_WIDTH) + 256, height: want.height + 45 },
    deviceScaleFactor: DSF,
    reducedMotion: "no-preference",
  });
  await context.addInitScript(
    ({ css, cursor, track }) => {
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = css;
        document.head.append(style);
        // Every animation frame until the study first paints, so the clip can start
        // there and skip the reload's blank page; then every 200ms for its extent.
        const w = window as unknown as { trackContent: () => void; __capturePaintedAt?: number };
        const painted = () =>
          track
            ? (w.trackContent(),
              (window as unknown as { __captureContent: unknown }).__captureContent !== null)
            : [
                ...(document.querySelector('[class~="@container"]')?.querySelectorAll("*") ?? []),
              ].some((el) => el.getBoundingClientRect().width > 0);
        const first = () => {
          if (!painted()) return requestAnimationFrame(first);
          w.__capturePaintedAt = Date.now() / 1000;
          if (track) setInterval(() => w.trackContent(), 200);
        };
        requestAnimationFrame(first);
        if (!cursor) return;
        const el = document.createElement("div");
        el.id = "capture-cursor";
        document.body.append(el);
        window.addEventListener(
          "pointermove",
          (e) => {
            el.style.display = "block";
            el.style.transform = `translate(${e.clientX - 3}px, ${e.clientY - 2}px)`;
          },
          { capture: true, passive: true },
        );
      });
    },
    { css: CAPTURE_CSS, cursor, track: !study.capture.fullBleed },
  );
  if (!study.capture.fullBleed) await context.addInitScript(TRACK_CONTENT);

  const page = await context.newPage();
  await page.goto(`${url}/studies/${study.id}`, { waitUntil: "load" });
  const box = await fitFrame(page, want);

  const cdp = await context.newCDPSession(page);
  const frames: Frame[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    frames.push({ ts: metadata.timestamp ?? Date.now() / 1000, data: Buffer.from(data, "base64") });
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const vp = page.viewportSize()!;
  await cdp.send("Page.startScreencast", {
    format: "jpeg",
    quality: 95,
    maxWidth: vp.width * DSF,
    maxHeight: vp.height * DSF,
  });

  await page.reload({ waitUntil: "load" });
  await runSteps(page, box, study.capture.steps);

  const end = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");

  const paintedAt = await page.evaluate(
    () => (window as unknown as { __capturePaintedAt?: number }).__capturePaintedAt,
  );
  if (paintedAt === undefined) throw new Error(`${study.id}: the study never painted`);
  // Keep the frame on screen when it first painted, drop the blank reload before it.
  const start = frames.findLastIndex((f) => f.ts <= paintedAt);
  frames.splice(0, Math.max(0, start));

  let content: Box | null = null;
  if (!fullBleed) {
    const c = await page.evaluate(
      () =>
        (
          window as unknown as {
            __captureContent: { l: number; t: number; r: number; b: number } | null;
          }
        ).__captureContent,
    );
    if (!c) throw new Error(`${study.id}: no visible content found in the study frame`);
    content = { x: c.l, y: c.t, width: c.r - c.l, height: c.b - c.t };
  }
  await context.close();
  return { frames, end, content, frame: box, viewport: vp };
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
    // A frame that differs almost everywhere is a page still loading, not content.
    if ((r - l) * (b - t) > 0.6 * size.width * size.height) continue;
    u = u
      ? { l: Math.min(u.l, l), t: Math.min(u.t, t), r: Math.max(u.r, r), b: Math.max(u.b, b) }
      : { l, t, r, b };
  }
  return u && { x: u.l, y: u.t, width: u.r - u.l + 1, height: u.b - u.t + 1 };
}

/** Problems a viewer would notice, or an empty list. */
/** A contain preview: its background, size, and where the component sits in it, in its pixels. */
type Contain = { background: string; width: number; height: number; component: Box };

function intersect(a: Box, b: Box): Box | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const width = Math.min(a.x + a.width, b.x + b.width) - x;
  const height = Math.min(a.y + a.height, b.y + b.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function validate(out: string, contain: Contain | null): string[] {
  const problems: string[] = [];
  if (contain) {
    // What was painted, kept to the component's box so the cursor around it is not counted.
    const painted = pixelBounds(["-i", out], "null", contain.background, contain);
    const b = painted && intersect(painted, contain.component);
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

function encode(study: Study, { frames, end, content, frame, viewport }: Recording): string[] {
  if (frames.length < 2) return [`only ${frames.length} frames captured`];
  const tile = TILES[study.meta.tile];
  const fullBleed = study.capture.fullBleed ?? false;
  const outW = tile.cols * PREVIEW_CELL_PX;
  const outH = tile.rows * PREVIEW_CELL_PX;
  const dir = mkdtempSync(join(tmpdir(), `capture-${study.id}-`));

  const lines = ["ffconcat version 1.0"];
  frames.forEach((f, i) => {
    const name = `f${String(i).padStart(5, "0")}.jpg`;
    writeFileSync(join(dir, name), f.data);
    const next = frames[i + 1]?.ts ?? end;
    lines.push(`file ${name}`, `duration ${Math.max(next - f.ts, 0.001).toFixed(4)}`);
  });
  lines.push(`file f${String(frames.length - 1).padStart(5, "0")}.jpg`);
  writeFileSync(join(dir, "list.txt"), lines.join("\n"));

  const last = join(dir, `f${String(frames.length - 1).padStart(5, "0")}.jpg`);
  const [imageWidth] = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "stream=width",
    "-of",
    "csv=p=0",
    last,
  ])
    .toString()
    .trim()
    .split(",")
    .map(Number);
  const px = imageWidth! / viewport.width;
  const scaled = (b: Box) => [b.width, b.height, b.x, b.y].map((v) => Math.round(v * px));
  // Inset past the frame's edges: the shell's header border sits on its top row.
  const inner = {
    x: frame.x + 2,
    y: frame.y + 2,
    width: frame.width - 4,
    height: frame.height - 4,
  };
  const [fw, fh, fx, fy] = scaled(inner) as [number, number, number, number];
  const background = pixel(last, fx + 4, fy + 4);
  let crop = inner;
  if (content) {
    // Centre on what actually paints (glyphs, not line boxes), kept to the DOM box
    // so the cursor moving around the component is not counted.
    const painted = pixelBounds(
      ["-f", "concat", "-safe", "0", "-i", join(dir, "list.txt")],
      `crop=${fw}:${fh}:${fx}:${fy}`,
      background,
      { width: fw, height: fh },
    );
    const seen =
      painted &&
      intersect(
        {
          x: inner.x + painted.x / px,
          y: inner.y + painted.y / px,
          width: painted.width / px,
          height: painted.height / px,
        },
        {
          x: content.x - 2,
          y: content.y - 2,
          width: content.width + 4,
          height: content.height + 4,
        },
      );
    crop = frameOnContent(
      seen ?? content,
      tile.cols / tile.rows,
      (tile.cols * PREVIEW_CELL_PX) / DSF,
    );
  }
  const region = scaled(crop) as [number, number, number, number];
  const margin = Math.max(region[0]!, region[1]!);
  const framing = fullBleed
    ? `crop=${region.join(":")},scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${outW}:${outH}`
    : `crop=${fw}:${fh}:${fx}:${fy},pad=iw+${2 * margin}:ih+${2 * margin}:${margin}:${margin}:color=0x${background},crop=${region[0]}:${region[1]}:${region[2]! - fx! + margin}:${region[3]! - fy! + margin},scale=${outW}:${outH}:flags=lanczos`;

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
      join(dir, "list.txt"),
      "-vf",
      `${framing},fps=${FPS},format=yuv420p`,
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

  const kb = (p: string) => Math.round(statSync(p).size / 1024);
  console.log(
    `${study.id}: ${duration.toFixed(1)}s, ${(frames.length / duration).toFixed(0)} fps captured, ${outW}x${outH}, ${kb(out)} KB`,
  );
  return validate(
    out,
    fullBleed
      ? null
      : {
          background,
          width: outW,
          height: outH,
          component: {
            x: ((content!.x - crop.x) / crop.width) * outW - 4,
            y: ((content!.y - crop.y) / crop.height) * outH - 4,
            width: (content!.width / crop.width) * outW + 8,
            height: (content!.height / crop.height) * outH + 8,
          },
        },
  );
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
    const problems = encode(study, await record(browser, server.url, study));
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
