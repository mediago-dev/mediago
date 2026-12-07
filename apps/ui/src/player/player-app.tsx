import { useMemoizedFn, useSize } from "ahooks";
import { ListVideo, LoaderCircle, RefreshCw } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import videojs from "video.js";
import itVideoJsMessages from "video.js/dist/lang/it.json";
import zhCNVideoJsMessages from "video.js/dist/lang/zh-CN.json";
import zhTWVideoJsMessages from "video.js/dist/lang/zh-TW.json";
import "video.js/dist/video-js.css";
import "@videojs/themes/dist/sea/index.css";
import "./player-theme.css";
import useSWR from "swr";
import type Player from "video.js/dist/types/player";
import emptyPlayer from "@/assets/images/empty-player.png";
import errorPlayer from "@/assets/images/error-player.png";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/utils";
import {
  type VideoItem,
  getVideoById,
  getVideoList,
  getVideoListKey,
  getVideoURL,
} from "./api";
import { playerLanguage } from "./i18n";

videojs.addLanguage("it", itVideoJsMessages);
videojs.addLanguage("zh-CN", zhCNVideoJsMessages);
videojs.addLanguage("zh-TW", zhTWVideoJsMessages);

interface PlaylistItemProps {
  video: VideoItem;
  isActive: boolean;
  onClick: (video: VideoItem) => void;
  variant?: "desktop" | "mobile";
}

const PlaylistItem = memo(function PlaylistItem({
  video,
  isActive,
  onClick,
  variant = "desktop",
}: PlaylistItemProps) {
  const handleClick = useMemoizedFn(() => onClick(video));

  if (variant === "mobile") {
    return (
      <li>
        <button
          type="button"
          onClick={handleClick}
          className={cn(
            "w-full cursor-pointer rounded-md border p-3 text-left text-sm transition-colors hover:bg-accent",
            {
              "border-blue-500 bg-blue-50 text-blue-600 dark:border-blue-500 dark:bg-blue-950 dark:text-blue-400":
                isActive,
            },
          )}
        >
          <div className="line-clamp-2">{video.title}</div>
        </button>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        onClick={handleClick}
        className={cn(
          "w-full cursor-pointer rounded-md p-3 text-left text-sm transition-colors hover:bg-accent",
          {
            "bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-400":
              isActive,
          },
        )}
      >
        <div className="line-clamp-2">{video.title}</div>
      </button>
    </li>
  );
});

interface PlayerFeedbackProps {
  title: string;
  description: string;
  illustration?: string;
  loading?: boolean;
  onRetry?: () => void;
}

function PlayerFeedback({
  title,
  description,
  illustration,
  loading = false,
  onRetry,
}: PlayerFeedbackProps) {
  const { t } = useTranslation();

  return (
    <div className="flex h-full w-full items-center justify-center bg-[#141415] px-6 text-white">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        {loading ? (
          <LoaderCircle className="size-8 animate-spin text-blue-400" />
        ) : illustration ? (
          <img
            src={illustration}
            alt=""
            aria-hidden="true"
            className="h-36 w-52 object-contain sm:h-40 sm:w-60"
          />
        ) : null}
        <div className="space-y-1.5">
          <h1 className="text-base font-semibold">{title}</h1>
          <p className="text-sm text-white/60">{description}</p>
        </div>
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md bg-blue-500 px-4 text-sm font-medium text-white transition-colors hover:bg-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
          >
            <RefreshCw className="size-4" />
            {t("refresh")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default function PlayerApp() {
  const { t } = useTranslation();
  const [currentVideo, setCurrentVideo] = useState("");
  const [open, setOpen] = useState(false);
  const videoRef = useRef<HTMLDivElement>(null);
  const videoContainer = useRef<HTMLDivElement>(null);
  const playerRef = useRef<Player | null>(null);
  const size = useSize(videoContainer);

  const {
    data: videoList,
    error,
    isLoading,
    mutate,
  } = useSWR(getVideoListKey, getVideoList, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
  const hasVideos = Array.isArray(videoList) && videoList.length > 0;

  const syncPlayerSize = useMemoizedFn(() => {
    const player = playerRef.current;
    if (!player || player.isDisposed()) return;
    const videoWidth = player.videoWidth();
    const videoHeight = player.videoHeight();
    const containerWidth = size?.width || 0;
    const containerHeight = size?.height || 0;
    if (!videoWidth || !videoHeight || !containerWidth || !containerHeight) {
      return;
    }

    const containerAspect = containerWidth / containerHeight;
    const videoAspect = videoWidth / videoHeight;
    if (containerAspect > videoAspect) {
      player.width(containerHeight * videoAspect);
      player.height(containerHeight);
    } else {
      player.width(containerWidth);
      player.height(containerWidth / videoAspect);
    }
  });

  useEffect(() => {
    syncPlayerSize();
  }, [size?.width, size?.height, syncPlayerSize]);

  const changeVideoAndPlay = useMemoizedFn((url: string, mimeType?: string) => {
    if (!playerRef.current || playerRef.current.isDisposed()) return;
    setCurrentVideo(url);
    playerRef.current.src({
      src: getVideoURL(url),
      type: mimeType || "video/mp4",
    });
    void playerRef.current.play()?.catch(() => undefined);
  });

  useEffect(() => {
    if (!hasVideos) return;

    if (!playerRef.current) {
      const videoElement = document.createElement("video-js");
      videoRef.current?.appendChild(videoElement);

      playerRef.current = videojs(videoElement, {
        controls: true,
        language: playerLanguage,
      });

      playerRef.current.on("loadedmetadata", () => {
        syncPlayerSize();
      });
    }

    return () => {
      if (playerRef.current && !playerRef.current.isDisposed()) {
        playerRef.current.dispose();
        playerRef.current = null;
      }
    };
  }, [syncPlayerSize, hasVideos]);

  useEffect(() => {
    if (!playerRef.current || !hasVideos) return;

    const params = new URLSearchParams(window.location.search);
    const rawId = params.get("id");
    const parsedId = rawId ? Number(rawId) : Number.NaN;

    if (Number.isInteger(parsedId) && parsedId > 0) {
      const controller = new AbortController();
      void getVideoById(parsedId, controller.signal)
        .then((video) => {
          if (!controller.signal.aborted && video?.url) {
            changeVideoAndPlay(video.url, video.mimeType);
          }
        })
        .catch(() => {
          if (
            !controller.signal.aborted &&
            Array.isArray(videoList) &&
            videoList.length > 0
          ) {
            const first = videoList[0];
            changeVideoAndPlay(first.url, first.mimeType);
          }
        });
      return () => controller.abort();
    }

    if (Array.isArray(videoList) && videoList.length > 0) {
      const first = videoList[0];
      changeVideoAndPlay(first.url, first.mimeType);
    }
  }, [videoList, hasVideos, changeVideoAndPlay]);

  const handleVideoClick = useMemoizedFn((video: VideoItem) => {
    changeVideoAndPlay(video.url, video.mimeType);
    setOpen(false);
  });

  if (isLoading) {
    return (
      <PlayerFeedback
        loading
        title={t("loadingTitle")}
        description={t("loadingDescription")}
      />
    );
  }

  if (error) {
    return (
      <PlayerFeedback
        illustration={errorPlayer}
        title={t("errorTitle")}
        description={t("errorDescription")}
        onRetry={() => void mutate()}
      />
    );
  }

  if (!hasVideos) {
    return (
      <PlayerFeedback
        illustration={emptyPlayer}
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        onRetry={() => void mutate()}
      />
    );
  }

  return (
    <div className="group relative flex h-screen w-screen flex-col dark:bg-[#141415] md:flex-row">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          render={
            <button
              type="button"
              className="absolute right-5 top-5 z-50 hidden cursor-pointer items-center gap-2 rounded-md border border-white/80 bg-black/50 px-3 py-1.5 text-sm text-white opacity-80 backdrop-blur-sm transition-all hover:bg-black/70 hover:opacity-100 focus-visible:opacity-100 md:flex"
            />
          }
        >
          <ListVideo className="size-4 shrink-0 stroke-[1.75]" />
          <span className="hidden sm:inline">{t("playlist")}</span>
        </SheetTrigger>

        <SheetContent
          side="right"
          className="hidden w-full sm:max-w-md md:block md:max-w-lg"
        >
          <SheetHeader>
            <SheetTitle>{t("playlist")}</SheetTitle>
          </SheetHeader>
          <ScrollArea className="mt-4 h-[calc(100vh-8rem)]">
            <ul className="flex flex-col gap-1 pr-4">
              {videoList?.map((video) => (
                <PlaylistItem
                  key={video.id}
                  video={video}
                  isActive={video.url === currentVideo}
                  onClick={handleVideoClick}
                />
              ))}
            </ul>
          </ScrollArea>
        </SheetContent>
      </Sheet>

      <div
        className="h-[40vh] w-full overflow-hidden bg-black md:h-full"
        data-vjs-player
        ref={videoContainer}
      >
        <div
          className="vjs-theme-sea flex h-full w-full items-center justify-center"
          ref={videoRef}
        />
      </div>

      <div className="block flex-1 overflow-hidden border-t border-border bg-background md:hidden">
        <div className="flex h-full flex-col p-4">
          <h3 className="mb-3 text-sm font-semibold">{t("playlist")}</h3>
          <ScrollArea className="flex-1">
            <ul className="flex flex-col gap-2 pr-4">
              {videoList?.map((video) => (
                <PlaylistItem
                  key={video.id}
                  video={video}
                  isActive={video.url === currentVideo}
                  onClick={handleVideoClick}
                  variant="mobile"
                />
              ))}
            </ul>
          </ScrollArea>
        </div>
      </div>
    </div>
  );
}
