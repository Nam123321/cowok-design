import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installTauriSidecarFetchBridge } from "./lib/tauri-sidecar-fetch";

installTauriSidecarFetchBridge();

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
