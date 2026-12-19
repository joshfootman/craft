import type { Capture } from "~/types/capture";

export const capture: Capture = {
  steps: [
    { wait: 600 },
    { click: "text=Menu" },
    { wait: 1400 },
    { hover: "[data-menu-item] >> nth=1", over: 600 },
    { wait: 500 },
    { hover: "[data-menu-item] >> nth=2", over: 400 },
    { wait: 700 },
    { click: "text=Close" },
    { wait: 1200 },
  ],
};
