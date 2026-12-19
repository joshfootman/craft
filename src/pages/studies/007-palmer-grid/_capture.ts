import type { Capture } from "~/types/capture";

export const capture: Capture = {
  fullBleed: true,
  steps: [
    { wait: 1000 },
    {
      drag: [
        [0.65, 0.65],
        [0.3, 0.3],
      ],
      over: 700,
    },
    { wait: 1400 },
    {
      drag: [
        [0.3, 0.6],
        [0.7, 0.4],
      ],
      over: 700,
    },
    { wait: 1400 },
  ],
};
