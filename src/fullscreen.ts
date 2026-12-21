import { useSyncExternalStore } from "react";

// The whole page goes fullscreen, so the menus come with it. Inside an
// iframe (as in Giraffe) the browser only allows this if the frame was
// given allow="fullscreen"; document.fullscreenEnabled says whether it was.
export const canFullscreen = () => document.fullscreenEnabled === true;

export function toggleFullscreen() {
  // both return promises that reject if the browser refuses; it then just
  // stays as it was
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  } else {
    document.documentElement.requestFullscreen().catch(() => {});
  }
}

const subscribe = (onChange: () => void) => {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
};

export const useIsFullscreen = () =>
  useSyncExternalStore(subscribe, () => document.fullscreenElement !== null);
