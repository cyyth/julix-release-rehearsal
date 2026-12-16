// Live: the server's events (files anyone changed, runs, the variables, the session) to the page. The page's state
// takes most of them as they are (client/state/); this hook does the rest: reads what changed, and the toasts.
import type { useToasts } from "@paperboatlab/ui";
import { useEffect, type Dispatch, type RefObject } from "react";
import { api, listen, type Paused } from "./api.ts";
import { docsUrl, toast } from "./help.ts";
import { lastFigure } from "./state/figures.ts";
import type { PageAction } from "./state/page.tsx";
import { startingStep } from "./state/starting.ts";

type Toasts = ReturnType<typeof useToasts>;

export function useServerEvents(on: {
  dispatch: Dispatch<PageAction>;
  /** The file shown. */
  current: RefObject<string | null>;
  /** The "Starting Julia" toast, while it is up. */
  starting: RefObject<number | null>;
  /** This page moves the server to another folder: it reloads itself, not on the event. */
  switching: RefObject<boolean>;
  /** The file tree read again. */
  reload: () => void;
  /** A file's text read again from disk. */
  reread: (path: string) => void;
  /** The figures read again. */
  reloadFigures: () => void;
  /** A run (its id) ended with figures: the figure pane shows. */
  figureMade: (run: string) => void;
  /** A debug run waits (or goes on). */
  stopped: (p: Paused | null) => void;
  /** The session didn't start: why, in the toast `id` if one is up. */
  notStarted: (error: string, id: number | null) => void;
  /** A start began, or one succeeded: the last one's failure toast goes. */
  cleared: () => void;
  /** Another page moved the server to another workspace. */
  moved: () => void;
  show: Toasts["show"];
  fail: Toasts["fail"];
}) {
  const { dispatch, reload, reloadFigures, reread, show, notStarted, cleared } = on;
  // biome-ignore lint/correctness/useExhaustiveDependencies: listens again when these change, as App did
  useEffect(
    () =>
      listen((e) => {
        if (e.type === "files") {
          reload();
          const c = on.current.current;
          if (c && e.changed.includes(c)) reread(c);
        } else if (e.type === "run") {
          dispatch(e); // the page's state shows its last figure
          if (lastFigure(e.run)) {
            reloadFigures();
            on.figureMade(e.run.id);
          }
        } else if (e.type === "clc" || e.type === "output" || e.type === "variables") dispatch(e);
        else if (e.type === "figures") reloadFigures();
        // a Julia package installed or removed anywhere (paperboat#258): a new one is ready in this session, no restart; an
        // update takes effect after a session restart, offered here
        else if (e.type === "packages")
          show({
            title: e.title,
            detail: e.detail,
            state: "done",
            ...(e.id ? { help: docsUrl(e.id) } : {}),
            actions: e.restart
              ? [
                  {
                    label: "Restart session",
                    primary: true,
                    run: () => {
                      api.restart().catch(on.fail);
                    },
                  },
                  { label: "Later", run: () => {} },
                ]
              : undefined,
          });
        else if (e.type === "debug") on.stopped(e.paused);
        else if (e.type === "folder" && !on.switching.current) on.moved();
        else if (e.type === "session") {
          dispatch(e);
          if (e.state !== "stopped") cleared();
          const id = on.starting.current;
          const s = startingStep(e, id !== null);
          if (s?.step === "open") on.starting.current = show({ ...toast(s.said.id, s.said.vars), state: "working" });
          else if (s?.step === "failed") {
            notStarted(s.error, id);
            on.starting.current = null;
          } else if (s && id !== null) {
            const said = toast(s.said.id, s.said.vars);
            if (s.step === "update") show({ id, ...said, state: "working" });
            else {
              show({ id, ...said });
              on.starting.current = null;
            }
          }
        }
      }),
    [reload, reloadFigures, reread, show, notStarted, cleared, dispatch],
  );
}
