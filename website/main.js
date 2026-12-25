// Mobile menu and the footer year. The site works without this file.
const btn = document.querySelector(".menu-btn");
const nav = document.getElementById("site-nav");
if (btn && nav) {
  btn.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    btn.setAttribute("aria-expanded", String(open));
  });
  nav.addEventListener("click", (e) => {
    if (e.target instanceof HTMLAnchorElement) {
      nav.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    }
  });
}
const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());
