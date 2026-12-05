// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { handleContactSubmission } from "../contact";
import { createD1Database } from "./d1-adapter";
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
  message: "Bonjour,\nJe joue du saxophone alto.",
};

describe("handleContactSubmission", () => {
  let database: DatabaseSync;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    database = new DatabaseSync(":memory:");
    database.exec(`CREATE TABLE contact_submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nom TEXT NOT NULL,
      prenom TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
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
    const rows = database
      .prepare("SELECT nom, prenom, email, message FROM contact_submissions")
      .all();
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<
      string,
      unknown
    >;

    expect(response.status).toBe(200);
    // Un formulaire multipart transmet les retours à la ligne en CRLF, comme les navigateurs.
    expect(rows).toEqual([{ ...validFields, message: "Bonjour,\r\nJe joue du saxophone alto." }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.resend.com/emails");
    expect(payload.to).toBe("contact@amis-harmonie-sucy.fr");
    expect(payload.reply_to).toBe("camille@example.test");
    expect(payload.subject).toBe("Formulaire de contact : Camille Dupont");
    expect(payload.text).toContain("Bonjour,\nJe joue du saxophone alto.");
  });

  it("répond toujours succès si la copie e-mail échoue, le message restant enregistré", async () => {
    fetchMock.mockResolvedValueOnce(new Response("refus", { status: 422 }));

    const response = await handleContactSubmission(request(validFields));
    const count = database.prepare("SELECT COUNT(*) AS n FROM contact_submissions").get() as {
      n: number;
    };

    expect(response.status).toBe(200);
    expect(count.n).toBe(1);
    expect(logger.error).toHaveBeenCalledWith(
      "Copie e-mail du message de contact non envoyée",
      expect.any(Error),
      expect.anything()
    );
  });

  it("n'utilise pas une adresse invalide comme adresse de réponse", async () => {
    await handleContactSubmission(request({ ...validFields, email: "pas-une-adresse" }));
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<
      string,
      unknown
    >;

    expect(payload.to).toBe("contact@amis-harmonie-sucy.fr");
    expect(payload.reply_to).toBe("contact@amis-harmonie-sucy.fr");
  });

  it("refuse un formulaire incomplet sans rien enregistrer ni envoyer", async () => {
    const response = await handleContactSubmission(request({ ...validFields, message: "" }));
    const count = database.prepare("SELECT COUNT(*) AS n FROM contact_submissions").get() as {
      n: number;
    };

    expect(response.status).toBe(400);
    expect(count.n).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
