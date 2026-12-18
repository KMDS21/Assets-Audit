import { createRoot } from "react-dom/client";
import { AppProvider } from "./context.jsx";
import App from "./App.jsx";
import "./styles.css";
import "./backend.css";

createRoot(document.getElementById("root")).render(
  <AppProvider>
    <App />
  </AppProvider>,
);
