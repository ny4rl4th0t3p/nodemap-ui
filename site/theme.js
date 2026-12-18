// The light/dark switch, as on kunnandi.dev. Until it is used the page follows
// the system setting. The button stays hidden without JavaScript, since it
// could not do anything. The saved choice is applied earlier, by a line in
// each page's head, so the page never flashes the other theme.
const root = document.documentElement;
const button = document.querySelector(".theme-toggle");
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

const current = () => root.dataset.theme ?? (systemDark.matches ? "dark" : "light");
const label = () => {
  const next = current() === "dark" ? "light" : "dark";
  button.setAttribute("aria-label", `Switch to ${next} mode`);
  button.setAttribute("title", `Switch to ${next} mode`);
};

if (button) {
  button.hidden = false;
  label();
  button.addEventListener("click", () => {
    const next = current() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Storage can be blocked; the choice then lasts until the page is left.
    }
    label();
  });
  systemDark.addEventListener("change", label);
}
