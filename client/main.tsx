// Julix's page: the kit's styles, then the app's own (client/app.css), then the app.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "./app.css";
import "./shared.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { writeStored } from "@paperboatlab/ui";
import { loadSettings } from "@paperboatlab/ui/workspace";
import { App } from "./App.tsx";
import { guestMode, settingsIO } from "./api.ts";
import { PageProvider } from "./state/page.tsx";

document.documentElement.dataset.app = "julix";
// the settings first (theme, size: the first frame has them), then the app; the editor's old copy here goes (julix.toml
// was its source, and loadSettings moves that)
if (!guestMode) writeStored("julix.editor", null);
void loadSettings(settingsIO).then(async (settings) => {
  const root = document.getElementById("root");
  if (!root) throw new Error("the page has no #root");
  const page = createRoot(root);
  let access: import("./guest.tsx").Access | undefined;
  if (guestMode) {
    try {
      const response = await fetch("access");
      if (!response.ok) throw new Error();
      access = await response.json();
      if (!access || !Array.isArray(access.files)) throw new Error();
    } catch {
      page.render(<p>Shared workspace unavailable. Sign in again to reopen Julix.</p>);
      return;
    }
  }
  page.render(
    <StrictMode>
      <PageProvider fresh={guestMode}>
        <App settings={settings} access={access} />
      </PageProvider>
    </StrictMode>,
  );
});
