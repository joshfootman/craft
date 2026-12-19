import type { Capture } from "~/types/capture";

export const capture: Capture = {
  fullBleed: true,
  viewport: { width: 800, height: 1600 },
  steps: [{ wait: 800 }, { scroll: 2600, over: 4500 }, { wait: 800 }],
};
