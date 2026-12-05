// @vitest-environment node
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleContactSubmission } from "../contact";
import { createD1Database } from "./d1-adapter";
import { CONTACT_MESSAGES } from "@/lib/contact/fields";
import { logger } from "@/lib/logger";

vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
  getRequestLogContext: vi.fn(() => ({})),
}));

const originalDb = env.DB;
const originalApiKey = env.RESEND_API_KEY;

function request(fields: Record<string, string>): Request {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  return new Request("https://test.local/api/contact", { method: "POST", body });
}

const validFields = {
  nom: "Dupont",
  prenom: "Camille",
  email: "camille@example.test",
  telephone: "",
  message: "Bonjour,\nJe joue du saxophone alto.",
};

interface StoredRow {
  nom: string;
  prenom: string;
  email: string;
  telephone: string | null;
  message: string;
}

describe("handleContactSubmission", () => {
  let database: DatabaseSync;
  let fetchMock: ReturnType<typeof vi.fn>;

  function storedRows(): StoredRow[] {
    return database
      .prepare("SELECT nom, prenom, email, telephone, message FROM contact_submissions")
      .all() as unknown as StoredRow[];
  }

  function sentPayload(): Record<string, unknown> {
    return JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    database = new DatabaseSync(":memory:");
    // Table telle que créée par 0001, puis la migration du téléphone.
    database.exec(`CREATE TABLE contact_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nom TEXT NOT NULL,
      prenom TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    database.exec(readFileSync("migrations/0021_add_contact_phone.sql", "utf8"));
    Object.assign(env, { DB: createD1Database(database), RESEND_API_KEY: "test-key" });
    fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ id: "mail-id" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    database.close();
    Object.assign(env, { DB: originalDb, RESEND_API_KEY: originalApiKey });
    vi.unstubAllGlobals();
  });

  it("enregistre le message et en envoie une copie à contact@, avec réponse à l'expéditeur", async () => {
    const response = await handleContactSubmission(request(validFields));
    const payload = sentPayload();

    expect(response.status).toBe(200);
    // Un formulaire multipart transmet les retours à la ligne en CRLF, comme les navigateurs.
    expect(storedRows()).toEqual([
      {
        ...validFields,
        telephone: null,
        message: "Bonjour,\r\nJe joue du saxophone alto.",
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.resend.com/emails");
    expect(payload.to).toBe("contact@amis-harmonie-sucy.fr");
    expect(payload.reply_to).toBe("camille@example.test");
    expect(payload.subject).toBe("Formulaire de contact : Camille Dupont");
    expect(payload.text).toContain("Bonjour,\nJe joue du saxophone alto.");
  });

  it("accepte un téléphone seul, sans e-mail", async () => {
    const response = await handleContactSubmission(
      request({ ...validFields, email: "", telephone: " 06 12 34 56 78 " })
    );
    const payload = sentPayload();

    expect(response.status).toBe(200);
    expect(storedRows()[0]).toMatchObject({ email: "", telephone: "06 12 34 56 78" });
    expect(payload.reply_to).toBe("contact@amis-harmonie-sucy.fr");
    expect(payload.text).toContain("Téléphone : 06 12 34 56 78");
    expect(payload.text).toContain("appelez ou envoyez un SMS au 06 12 34 56 78");
  });

  it("garde l'e-mail et le téléphone quand les deux sont donnés", async () => {
    await handleContactSubmission(request({ ...validFields, telephone: "+33 6 12 34 56 78" }));

    expect(storedRows()[0]).toMatchObject({
      email: "camille@example.test",
      telephone: "+33 6 12 34 56 78",
    });
    expect(sentPayload().reply_to).toBe("camille@example.test");
  });

  it("accepte un ancien formulaire sans champ téléphone", async () => {
    const { telephone: _telephone, ...withoutPhone } = validFields;
    const response = await handleContactSubmission(request(withoutPhone));

    expect(response.status).toBe(200);
    expect(storedRows()[0]?.telephone).toBeNull();
  });

  it.each([
    ["ni e-mail ni téléphone", { email: "", telephone: "  " }, CONTACT_MESSAGES.missingMeans],
    ["un téléphone invalide", { telephone: "pas un numéro" }, CONTACT_MESSAGES.invalidPhone],
    ["un téléphone trop court", { email: "", telephone: "12 34" }, CONTACT_MESSAGES.invalidPhone],
    ["une adresse e-mail invalide", { email: "camille@" }, CONTACT_MESSAGES.invalidEmail],
  ])("refuse %s, sans rien enregistrer ni envoyer", async (_label, overrides, error) => {
    const response = await handleContactSubmission(request({ ...validFields, ...overrides }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
    expect(storedRows()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("répond toujours succès si la copie e-mail échoue, le message restant enregistré", async () => {
    fetchMock.mockResolvedValueOnce(new Response("refus", { status: 422 }));

    const response = await handleContactSubmission(request(validFields));

    expect(response.status).toBe(200);
    expect(storedRows()).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledWith(
      "Copie e-mail du message de contact non envoyée",
      expect.any(Error),
      expect.anything()
    );
  });

  it("refuse un formulaire incomplet sans rien enregistrer ni envoyer", async () => {
    const response = await handleContactSubmission(request({ ...validFields, message: "" }));

    expect(response.status).toBe(400);
    expect(storedRows()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
