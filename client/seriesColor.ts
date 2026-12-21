import { seriesColor } from "@paperboatlab/ui/plot";

/** A series channel uses the kit's six theme-aware slots; event markers use muted ink instead. */
export function seriesLayerColor(index: number, from?: Element | null): string {
  if (index >= 0) return seriesColor(index, from);
  if (typeof document === "undefined") return "#4f4f4a";
  const element = from ?? document.documentElement;
  const style = getComputedStyle(element);
  const fallback = document.documentElement.dataset.theme === "dark" ? "--night-650" : "--grey-650";
  return style.getPropertyValue("--text-muted").trim() || style.getPropertyValue(fallback).trim() || "#4f4f4a";
}
