export type Preview = {
  video: string;
  poster: string;
  background: string;
  fit: "cover" | "contain";
};

const videos = import.meta.glob<string>("/src/pages/studies/*/preview.mp4", {
  query: "?url",
  import: "default",
  eager: true,
});
const posters = import.meta.glob<string>("/src/pages/studies/*/preview.jpg", {
  query: "?url",
  import: "default",
  eager: true,
});
const details = import.meta.glob<Pick<Preview, "background" | "fit">>(
  "/src/pages/studies/*/preview.json",
  {
    import: "default",
    eager: true,
  },
);

const studyId = (path: string) => path.split("/")[4]!;

export function loadPreviews(): Record<string, Preview> {
  const previews: Record<string, Preview> = {};
  for (const [path, video] of Object.entries(videos)) {
    const poster = posters[path.replace(/\.mp4$/, ".jpg")];
    const detail = details[path.replace(/\.mp4$/, ".json")];
    if (poster && detail) previews[studyId(path)] = { video, poster, ...detail };
  }
  return previews;
}
