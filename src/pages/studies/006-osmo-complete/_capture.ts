import type { Capture } from "~/types/capture";

export const capture: Capture = {
  fullBleed: true,
  steps: [
    { wait: 800 },
    { click: "text=Menu" },
    { wait: 1200 },
    { hover: "text=Our Work" },
    { wait: 800 },
    { key: "Escape" },
    { wait: 1200 },
  ],
};
