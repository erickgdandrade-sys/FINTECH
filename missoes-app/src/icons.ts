// Ícones Phosphor (licença MIT) — https://phosphoricons.com
// Só os ícones listados aqui entram no app.
const files = import.meta.glob(
  [
  "../node_modules/@phosphor-icons/core/assets/fill/coffee-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/hamburger-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/shopping-cart-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/t-shirt-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/pill-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/flower-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/cookie-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/package-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/broom-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/credit-card-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/note-pencil-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/star-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/map-trifold-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/list-checks-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/plus-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/lightning-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/heart-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/crosshair-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/arrows-left-right-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/map-pin-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/clock-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/check-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/speaker-high-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/speaker-slash-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/bell-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/trophy-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/target-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/navigation-arrow-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/trash-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/x-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/sign-out-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/user-plus-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/hand-heart-fill.svg",
  "../node_modules/@phosphor-icons/core/assets/fill/warning-fill.svg",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

const byName: Record<string, string> = {};
for (const [path, svg] of Object.entries(files)) {
  byName[path.split("/").pop()!.replace(/-fill\.svg$/, "")] = svg;
}

/** SVG inline de um ícone (cor = currentColor). */
export function ic(name: string, cls = "") {
  const svg = byName[name] || byName["star"];
  return svg.replace("<svg ", `<svg class="ic ${cls}" aria-hidden="true" `);
}
