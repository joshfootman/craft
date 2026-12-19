import type { Capture } from "~/types/capture";

export const capture: Capture = {
  fullBleed: true,
  viewport: { width: 1120, height: 620 },
  steps: [
    { wait: 500 },
    { hover: "text=Range of genres" },
    { wait: 600 },
    { hover: "text=Free shipping", over: 800 },
    { wait: 600 },
    { hover: "text=Affordable", over: 800 },
    { wait: 600 },
    { hover: "text=Curated books", over: 600 },
    { wait: 800 },
  ],
};
