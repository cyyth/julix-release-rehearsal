import type { Output, Variable } from "../shared/types.ts";
export type RuntimeView = {
  runs?: {
    id: string;
    kind?: "cell" | "file" | "line" | "console";
    line?: number;
    started?: string;
    ms?: number;
    state: string;
    mine: boolean;
    cancellable: boolean;
    outputs: Output[];
    version: number;
    path: string;
    request?: string;
    variable?: string;
  }[];
  variables?: Variable[];
};
