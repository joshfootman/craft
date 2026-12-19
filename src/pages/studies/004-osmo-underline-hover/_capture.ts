import type { Capture } from "~/types/capture";

export const capture: Capture = {
  steps: [
    { wait: 400 },
    { hover: "text=Instagram" },
    { wait: 500 },
    { hover: "text=LinkedIn", over: 450 },
    { wait: 500 },
    { hover: "text=X/Twitter", over: 450 },
    { wait: 500 },
    { hover: "text=Awwwards", over: 450 },
    { wait: 500 },
    { move: [0.7, 0.9] },
    { wait: 600 },
  ],
};
