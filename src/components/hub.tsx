import { useEffect, useRef, type CSSProperties } from "react";
import { groupStudies } from "~/lib/studies";
import { getPattern } from "~/lib/patterns";
import { packMosaic, type Placement } from "~/lib/mosaic";
import type { Preview } from "~/lib/previews";
import { PatternBg } from "~/components/pattern-bg";
import type { Meta } from "~/types/study";

const area = (p: Placement) => `${p.row + 1} / ${p.col + 1} / span ${p.rows} / span ${p.cols}`;

function PreviewVideo({ preview }: { preview: Preview }) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!video || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // React does not reflect `muted` onto hydrated elements, and autoplay needs it.
    video.muted = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) video.play().catch(() => {});
      else video.pause();
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  return (
    <video
      ref={ref}
      src={preview.video}
      poster={preview.poster}
      muted
      loop
      playsInline
      preload="none"
      aria-hidden
      className={`absolute inset-0 size-full ${preview.fit === "cover" ? "object-cover" : "object-contain"}`}
    />
  );
}

function StudyTile({
  study,
  preview,
  style,
}: {
  study: Meta;
  preview?: Preview;
  style: CSSProperties;
}) {
  return (
    <a
      href={`/studies/${study.id}`}
      style={style}
      className="group flex flex-col gap-2 rounded-2xl bg-black/[0.05] p-1.5 pb-2 transition-colors duration-200 ease-out outline-none [grid-area:var(--area-sm)] hover:bg-black/[0.08] focus-visible:ring-2 focus-visible:ring-ring/50 @xl:[grid-area:var(--area-lg)]"
    >
      <div
        className="relative flex-1 overflow-hidden rounded-xl border border-black/5"
        style={{ background: preview?.background }}
      >
        <div className="absolute inset-0 transition-transform duration-300 ease-out group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100">
          {preview ? (
            <PreviewVideo preview={preview} />
          ) : (
            <PatternBg pattern={getPattern(study.id)} />
          )}
        </div>
      </div>
      <h3 className="truncate px-1.5 text-sm font-medium">{study.title}</h3>
    </a>
  );
}

function StudyGroup({
  title,
  studies,
  previews,
}: {
  title: string;
  studies: Meta[];
  previews: Record<string, Preview>;
}) {
  const tiles = studies.map((s) => s.tile);
  const narrow = packMosaic(tiles, 4);
  const wide = packMosaic(tiles, 8);

  return (
    <section className="flex flex-col gap-5">
      <header className="flex items-baseline justify-between gap-4 px-1">
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h2>
        <span className="text-sm text-muted-foreground tabular-nums">
          {studies.length} {studies.length === 1 ? "study" : "studies"}
        </span>
      </header>
      <div className="@container">
        <div className="grid auto-rows-[calc((100cqw-2.25rem)/4)] grid-cols-4 gap-3 @xl:auto-rows-[calc((100cqw-5.25rem)/8)] @xl:grid-cols-8">
          {studies.map((study, i) => (
            <StudyTile
              key={study.id}
              study={study}
              preview={previews[study.id]}
              style={
                { "--area-sm": area(narrow[i]!), "--area-lg": area(wide[i]!) } as CSSProperties
              }
            />
          ))}
        </div>
      </div>
    </section>
  );
}

export function Hub({ studies, previews }: { studies: Meta[]; previews: Record<string, Preview> }) {
  const { breakdowns, standalone } = groupStudies(studies);
  const groups = [...breakdowns.entries()].filter(([, group]) => group.length > 1);
  const other = [
    ...[...breakdowns.values()].filter((group) => group.length === 1).flat(),
    ...standalone,
  ];

  return (
    <div className="flex w-full flex-col gap-20 px-6 py-12 md:px-[16vw] lg:px-[26vw]">
      {groups.map(([category, categoryStudies]) => (
        <StudyGroup key={category} title={category} studies={categoryStudies} previews={previews} />
      ))}
      {other.length > 0 && <StudyGroup title="Other" studies={other} previews={previews} />}
    </div>
  );
}
