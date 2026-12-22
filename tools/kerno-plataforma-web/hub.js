/* Auto-scaling section registry. Add new entries here to grow the hub. */
const KERNO_SECTIONS = [
  { id: "personajes", label: "Generador de Personajes", href: "personajes/index.html", active: true }
];

const grid = document.getElementById("hub-grid");
grid.innerHTML = KERNO_SECTIONS.map(sec => `
  <a class="hub-tile ${sec.active ? "" : "disabled"}" href="${sec.href}">
    <span>${sec.label}</span>
    <span class="hub-arrow">→</span>
  </a>
`).join("");
