export const CATEGORIES: Record<string, { icon: string; label: string }> = {
  cafe: { icon: "coffee", label: "Café" },
  comida: { icon: "hamburger", label: "Comida" },
  mercado: { icon: "shopping-cart", label: "Mercado" },
  roupa: { icon: "t-shirt", label: "Lavanderia" },
  farmacia: { icon: "pill", label: "Farmácia" },
  flores: { icon: "flower", label: "Flores" },
  doce: { icon: "cookie", label: "Doce" },
  pacote: { icon: "package", label: "Buscar algo" },
  casa: { icon: "broom", label: "Casa" },
  conta: { icon: "credit-card", label: "Pagar conta" },
  lembrar: { icon: "note-pencil", label: "Lembrete" },
  outro: { icon: "star", label: "Outro" },
};

export const REWARDS = [
  "Vou amar isso",
  "+1 beijo garantido",
  "Massagem liberada",
  "Escolhe o filme hoje",
  "Jantar por minha conta",
];

/** Região de Criciúma + Içara (SC). */
export const REGION = {
  south: -28.82,
  west: -49.52,
  north: -28.56,
  east: -49.18,
};

export const CITIES = [
  { name: "Criciúma", lat: -28.6775, lng: -49.3697, zoom: 14 },
  { name: "Içara", lat: -28.7135, lng: -49.3087, zoom: 14 },
  { name: "Criciúma + Içara", lat: -28.695, lng: -49.34, zoom: 13 },
];

export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function fmtDist(m: number) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(2).replace(".", ",")} km`;
}
