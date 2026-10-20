// Videos with one player that a list and each "Watch this part" both use: a practice set's "Watch
// first" (a problem that follows a video's example starts it where that example starts), and a
// notes topic's videos (a concept starts it where it's shown). YouTube's privacy-enhanced player
// (youtube-nocookie.com).

import { useQuery } from "@tanstack/react-query";
import { createContext, useContext, useRef, useState, type ReactNode } from "react";

import { api, type NoteVideo, type Video } from "../api";

type Playing = { video: Video; at: number; key: number };
const PlayerContext = createContext<{ playing: Playing | null; play: (video: Video, at?: number) => void } | null>(null);

export function VideoPlayerProvider({ children }: { children: ReactNode }) {
  const [playing, setPlaying] = useState<Playing | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const play = (video: Video, at = 0) => {
    setPlaying((p) => ({ video, at, key: (p?.key ?? 0) + 1 })); // a new key restarts it, also at the same time
    top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  return (
    <PlayerContext.Provider value={{ playing, play }}>
      <div ref={top} />
      {children}
    </PlayerContext.Provider>
  );
}

export function useVideoPlayer() {
  return useContext(PlayerContext);
}

/** "Discrete Math - 1.5.1 Nested Quantifiers" → "1.5.1 Nested Quantifiers" (the series name is said once). */
export const shortTitle = (title: string) => title.replace(/^.*?(?=\d+\.\d+\.\d+)/, "").replace(/^(\d+\.\d+\.\d+)\s*-\s*/, "$1 ");

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** The set's videos to watch first, and the player. Nothing when the set has none. */
export function WatchFirst({ setId }: { setId: number }) {
  const { data: videos } = useQuery({ queryKey: ["practice-videos", setId], queryFn: () => api.practiceSetVideos(setId) });
  return <VideoList title="Watch first" videos={videos} className="mb-3" />;
}

/** A list of videos and the player (inside a VideoPlayerProvider). Nothing when there are none. */
export function VideoList(props: { title: string; videos: Video[] | undefined; id?: string; className?: string }) {
  const { title, videos, id, className = "" } = props;
  const player = useVideoPlayer();
  const [open, setOpen] = useState(true);
  if (!player || ((!videos || videos.length === 0) && !player.playing)) return null;
  const { playing, play } = player;

  return (
    <section id={id} aria-label={title} className={`scroll-mt-4 space-y-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 ${className}`}>
      <button onClick={() => setOpen(!open)} className="group flex w-full items-baseline justify-between gap-2 text-left active:transform-none">
        <h3 className="text-[15px] font-semibold">{title}</h3>
        <span className="text-xs text-zinc-400 group-hover:text-white">{open ? "Hide" : `${videos?.length ?? 0} video${videos?.length === 1 ? "" : "s"} · Show`}</span>
      </button>
      {open && (
        <>
          {playing && (
            <div className="space-y-1">
              <div className="aspect-video overflow-hidden rounded-lg bg-black">
                <iframe
                  key={playing.key}
                  title={playing.video.title}
                  src={`https://www.youtube-nocookie.com/embed/${playing.video.youtube_id}?start=${playing.at}&autoplay=1&rel=0`}
                  allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                  className="h-full w-full"
                />
              </div>
              <p className="flex items-baseline justify-between gap-3 text-xs text-zinc-400">
                <span className="min-w-0">
                  {playing.video.title}
                  {playing.at > 0 && ` · from ${clock(playing.at)}`}
                </span>
                {/* The player's own "Watch on YouTube" opens a window from inside the frame, which
                    some browsers drop: this is an ordinary link. */}
                <a
                  href={`https://www.youtube.com/watch?v=${playing.video.youtube_id}${playing.at > 0 ? `&t=${playing.at}s` : ""}`}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-zinc-300 hover:text-white"
                >
                  Open on YouTube ↗
                </a>
              </p>
            </div>
          )}
          <ul className="space-y-1">
            {(videos ?? []).map((v, i) => {
              const current = playing?.video.youtube_id === v.youtube_id;
              return (
                <li key={v.id}>
                  <button
                    onClick={() => play(v)}
                    className={`flex w-full items-baseline gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] ${current ? "bg-zinc-800 text-white" : "text-zinc-300 hover:bg-zinc-800/60"}`}
                  >
                    <span className="font-mono text-xs text-zinc-500">{i + 1}</span>
                    <span className="min-w-0 flex-1">{shortTitle(v.title)}</span>
                    <span className="text-xs text-zinc-500">{current ? "Playing" : "▶ Play"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

/** "▶ Watch this part: 1.5.1 Nested Quantifiers at 1:35": plays it in the page's player, or, where
 * there is none (the Notes tab beside an exercise), opens it on YouTube at that second. */
export function WatchPart({ video, className }: { video: NoteVideo; className: string }) {
  const player = useVideoPlayer();
  const label = `▶ Watch this part: ${shortTitle(video.title)} at ${video.at_label}`;
  if (player) {
    return (
      <button onClick={() => player.play(video, video.at)} className={className}>
        {label}
      </button>
    );
  }
  return (
    <a href={`https://www.youtube.com/watch?v=${video.youtube_id}&t=${video.at}s`} target="_blank" rel="noreferrer" className={`${className} hover:no-underline`}>
      {label} ↗
    </a>
  );
}
