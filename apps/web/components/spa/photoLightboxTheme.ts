/** Flip to `"dark"` to restore the black album / viewer. */
export const PHOTO_LIGHTBOX_THEME: "light" | "dark" = "light";

export function lightboxChrome() {
  const light = PHOTO_LIGHTBOX_THEME === "light";
  return {
    light,
    overlay: "fixed inset-0 z-[80] bg-black/35",
    panel: light
      ? "absolute inset-y-4 left-[5%] right-[5%] z-10 flex flex-col overflow-hidden rounded-2xl bg-white text-veda-900 shadow-2xl"
      : "absolute inset-y-4 left-[5%] right-[5%] z-10 flex flex-col overflow-hidden rounded-2xl bg-neutral-950 text-white shadow-2xl",
    viewerPanel: light
      ? "absolute inset-2 z-10 flex flex-col overflow-hidden rounded-2xl bg-white text-veda-900 shadow-2xl sm:inset-y-4 sm:left-[5%] sm:right-[5%]"
      : "absolute inset-2 z-10 flex flex-col overflow-hidden rounded-2xl bg-neutral-950 text-white shadow-2xl sm:inset-y-4 sm:left-[5%] sm:right-[5%]",
    header: light ? "text-veda-900" : "text-white",
    muted: light ? "text-foreground/55" : "text-white/70",
    close: light ? "rounded-full px-3 py-1 hover:bg-veda-100" : "rounded-full px-3 py-1 hover:bg-white/10",
    tabActive: light
      ? "border-b-2 border-veda-900 font-medium text-veda-900"
      : "border-b-2 border-white font-medium text-white",
    tabIdle: light
      ? "border-b-2 border-transparent text-foreground/50 hover:text-veda-900"
      : "border-b-2 border-transparent text-white/60 hover:text-white",
    chipActive: light ? "bg-veda-900 text-white" : "bg-white text-veda-900",
    chipIdle: light
      ? "bg-veda-100 text-veda-900 hover:bg-veda-200"
      : "bg-white/15 text-white hover:bg-white/25",
    empty: light ? "text-foreground/50" : "text-white/70",
    flagInline: light
      ? "rounded-full border border-veda-200 px-3 py-1 text-xs font-medium text-veda-900 hover:bg-veda-50"
      : "rounded-full border border-white/40 px-3 py-1 text-xs font-medium text-white hover:bg-white/10",
  };
}
