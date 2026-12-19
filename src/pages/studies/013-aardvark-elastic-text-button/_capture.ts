import type { Capture } from "~/types/capture";

export const capture: Capture = {
  steps: [
    { wait: 500 },
    { hover: "text=Explore books" },
    { wait: 1100 },
    { move: [0.5, 0.85] },
    { wait: 700 },
    { hover: "text=Explore books" },
    { wait: 1000 },
    { move: [0.8, 0.85] },
    { wait: 500 },
  ],
};
