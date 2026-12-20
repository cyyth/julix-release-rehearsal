// The page's state, shared: one reducer over the parts the window's pieces read, given to them by one context
// (`PageProvider` around `App`, `usePage()` inside). Each part is a pure module in client/state/ with its own tests.
import { createContext, useContext, useMemo, useReducer, type Dispatch, type ReactNode } from "react";
import { FIGURES, figuresReducer, type FiguresAction, type FiguresView } from "./figures.ts";
import { SESSION, sessionReducer, type SessionAction, type SessionView } from "./session.ts";
import { NO_TABS, storedTabs, tabsReducer, type TabsAction, type TabsView } from "./tabs.ts";

export type PageState = {
  /** The Julia session: runs, variables, a debug run's stop (client/state/session.ts). */
  session: SessionView;
  /** The tab strip (client/state/tabs.ts). */
  tabs: TabsView;
  /** The session's figures, and the one shown (client/state/figures.ts). */
  figures: FiguresView;
};

export type PageAction = SessionAction | TabsAction | FiguresAction;

/** The page as it opens: the tabs this browser kept, no session yet. */
export const firstPage = (): PageState => ({ session: SESSION, tabs: storedTabs(), figures: FIGURES });

export function pageReducer(s: PageState, a: PageAction): PageState {
  if (a.type.startsWith("tabs/")) {
    const tabs = tabsReducer(s.tabs, a as TabsAction);
    return tabs === s.tabs ? s : { ...s, tabs };
  }
  if (a.type.startsWith("figures/")) {
    const figures = figuresReducer(s.figures, a as FiguresAction);
    return figures === s.figures ? s : { ...s, figures };
  }
  const session = sessionReducer(s.session, a as SessionAction);
  // a run that ended with figures shows its last one
  const figures = a.type === "run" ? figuresReducer(s.figures, a) : s.figures;
  return session === s.session && figures === s.figures ? s : { ...s, session, figures };
}

const Page = createContext<{ state: PageState; dispatch: Dispatch<PageAction> } | null>(null);

export function PageProvider({ children, fresh = false }: { children: ReactNode; fresh?: boolean }) {
  const [state, dispatch] = useReducer(pageReducer, undefined, () =>
    fresh ? { session: SESSION, tabs: NO_TABS, figures: FIGURES } : firstPage(),
  );
  const value = useMemo(() => ({ state, dispatch }), [state]);
  return <Page value={value}>{children}</Page>;
}

/** The page's state and its dispatch; inside `PageProvider` only. */
export function usePage() {
  const page = useContext(Page);
  if (!page) throw new Error("usePage outside PageProvider");
  return page;
}
