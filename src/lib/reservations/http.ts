/** Réponses JSON et CSV des API admin des réservations : jamais mises en cache. */

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Identifiant strictement numérique (SQLite lirait « 10e-1 » comme 1). */
export function parseId(value: string | null): number | null {
  if (value === null || !/^\d{1,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function csvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  // Neutralise les formules à l'ouverture dans un tableur.
  // Un montant négatif (« -470,00 ») n'est pas une formule : il reste un nombre.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text) && !/^-\d+(,\d+)?$/.test(text)) {
    text = `'${text}`;
  }
  return /[",;\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** CSV pour Excel en français : séparateur « ; », BOM UTF-8. */
export function csvResponse(
  rows: Array<Array<string | number | null>>,
  filename: string
): Response {
  const csv = rows.map((row) => row.map(csvCell).join(";")).join("\r\n");
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename.replace(/[^a-z0-9._-]/gi, "-")}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Montant en centimes → « 12,50 » pour un tableur français. */
export function csvEuros(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}
