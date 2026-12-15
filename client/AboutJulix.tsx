// Help › About Julix: the kit's About with Julix's version, the Julia it runs on, and what it ships.
import { About, type Credit } from "@paperboatlab/ui";
import { useEffect, useState } from "react";
import { api, type Run } from "./api.ts";

/** What Julix itself ships; About adds the kit's libraries and the fonts. */
const CREDITS: Credit[] = [
  ["Julia", "the language and its runtime", "MIT", "https://julialang.org"],
  ["JulixPlot.jl", "figures", "MPL-2.0", "https://github.com/paperboatlab/JulixPlot.jl"],
  ["Cairo.jl, Colors.jl", "JulixPlot's drawing and colours", "MIT", "https://github.com/JuliaGraphics"],
  ["three.js", "3-D figures", "MIT", "https://threejs.org"],
];

export function AboutJulix({
  version,
  julia,
  failed,
  onClose,
}: {
  version: string;
  julia?: Run["runtime"];
  /** The last start failed (the console's line too): Julia didn't start, it doesn't wait for the first run. */
  failed?: boolean;
  onClose: () => void;
}) {
  const [paperboat, setPaperboat] = useState<string | null>();
  useEffect(() => {
    api.paperboat().then(
      (r) => setPaperboat(r.version),
      () => {},
    );
  }, []);
  return (
    <About
      app="julix"
      role="A Julia workbench"
      version={version}
      paperboat={paperboat}
      repo="paperboatlab/julix"
      credits={CREDITS}
      onClose={onClose}
      info={[
        julia ? `Julia ${julia.version}` : failed ? "Julia (didn't start)" : "Julia (starts with the first run)",
        julia?.backend,
        "paperboat-runtime/0",
      ]
        .filter(Boolean)
        .join(" · ")}
    />
  );
}
