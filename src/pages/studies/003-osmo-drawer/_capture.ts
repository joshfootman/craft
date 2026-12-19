import type { Capture } from "~/types/capture";

export const capture: Capture = {
  fullBleed: true,
  viewport: { width: 800, height: 800 },
  steps: [{ wait: 500 }, { click: "text=Menu" }, { wait: 1800 }, { key: "Escape" }, { wait: 1200 }],
};
