/* Applies the saved colour theme before first paint (external file for strict CSP). */
(function () {
  try {
    var t = localStorage.getItem("af_theme") || "light";
    if (t !== "dark" && t !== "light") t = "light";
    document.documentElement.setAttribute("data-theme", t);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", t === "light" ? "#f4f6f9" : "#0a1220");
  } catch (e) {
    /* storage unavailable — light theme stays */
  }
})();
