import type { Capture } from "~/types/capture";

export const capture: Capture = {
  steps: [
    { wait: 500 },
    { hover: "text=About Us" },
    { wait: 500 },
    { hover: "text=Our Work", over: 400 },
    { wait: 500 },
    { hover: "text=Services", over: 400 },
    { wait: 500 },
    { hover: "text=Contact Us", over: 500 },
    { wait: 600 },
    { move: [0.9, 0.9] },
    { wait: 600 },
  ],
};
