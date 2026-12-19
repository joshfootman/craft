import type { Capture } from "~/types/capture";

export const capture: Capture = {
  fullBleed: true,
  viewport: { width: 1280, height: 640 },
  steps: [
    { wait: 400 },
    { hover: "[data-reactive-card-item] >> nth=0" },
    { wait: 700 },
    { hover: "[data-reactive-card-item] >> nth=1", over: 500 },
    { wait: 700 },
    { hover: "[data-reactive-card-item] >> nth=2", over: 500 },
    { wait: 700 },
    { hover: "[data-reactive-card-item] >> nth=3", over: 500 },
    { wait: 700 },
    { move: [0.5, 0.97] },
    { wait: 700 },
  ],
};
