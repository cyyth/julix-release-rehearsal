// Julix's page: the kit's styles, then the app's own (client/app.css), then the app.
import "@paperboatlab/ui/tokens.css";
import "@paperboatlab/ui/ui.css";
import "./app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { writeStored } from "@paperboatlab/ui";
import { loadSettings } from "@paperboatlab/ui/workspace";
import { App } from "./App.tsx";
import { settingsIO } from "./api.ts";
import { PageProvider } from "./state/page.tsx";

document.documentElement.dataset.app = "julix";
// the settings first (theme, size: the first frame has them), then the app; the editor's old copy here goes (julix.toml
// was its source, and loadSettings moves that)
writeStored("julix.editor", null);
void loadSettings(settingsIO).then((settings) => {
  const root = document.getElementById("root");
  if (!root) throw new Error("the page has no #root");
  createRoot(root).render(
    <StrictMode>
      <PageProvider>
        <App settings={settings} />
      </PageProvider>
    </StrictMode>,
  );
});
