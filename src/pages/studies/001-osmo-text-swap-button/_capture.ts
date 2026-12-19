import type { Capture } from "~/types/capture";

export const capture: Capture = {
  steps: [
    { wait: 500 },
    { hover: "button" },
    { wait: 700 },
    { click: "button" },
    { wait: 900 },
    { click: "button" },
    { wait: 700 },
    { move: [0.5, 0.95] },
    { wait: 500 },
  ],
};
