import type { Variable } from "../shared/types.ts";
export type RuntimeView = {
  runs?: {
    id: string;
    started?: string;
    ms?: number;
    state: string;
    mine: boolean;
    cancellable: boolean;
    output: string;
    figures: { n: number; mime: string }[];
    version: number;
    path: string;
    request?: string;
    variable?: string;
  }[];
  variables?: Variable[];
};
