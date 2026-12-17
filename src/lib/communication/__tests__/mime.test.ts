// @vitest-environment node
import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { buildMime, buildRawMime } from "../mime";
import { COMM_ORIGIN, httpsDestination } from "../links";
import { newToken } from "../tokens";

const input = {
  senderName: "Les Amis de l’Harmonie",
  senderEmail: "boite@example.test",
  recipient: "abonne@example.test",
  replyTo: "reponse@example.test",
  subject: "L’été en musique — bientôt à Sucy !".repeat(3),
  unsubscribeUrl: `${COMM_ORIGIN}/m/u/${newToken()}`,
  html: "<p>Rendez-vous cet été !</p>",
  text: "Rendez-vous cet été !",
};

describe("MIME des campagnes", () => {
  it("encode l’objet UTF-8, les deux contenus et le désabonnement en un clic", () => {
    const raw = buildRawMime(input);
    expect(raw).toMatch(/^[A-Za-z0-9_-]+$/);
    const mime = Buffer.from(raw, "base64url").toString("utf8");
    expect(mime).toContain("Content-Type: multipart/alternative");
    expect(mime).toContain("Content-Type: text/plain; charset=UTF-8");
    expect(mime).toContain("Content-Type: text/html; charset=UTF-8");
    expect(mime).toContain(`List-Unsubscribe:\r\n <${input.unsubscribeUrl}>\r\n`);
    expect(Math.max(...mime.split("\r\n").map((line) => line.length))).toBeLessThanOrEqual(78);
    expect(mime).toContain("List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n");
    const subject = mime.split("Subject: ")[1].split("\r\nList-Unsubscribe:")[0];
    expect(
      Array.from(subject.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g), (match) =>
        Buffer.from(match[1], "base64").toString("utf8")
      ).join("")
    ).toBe(input.subject);
  });

  it.each([
    "senderName",
    "senderEmail",
    "recipient",
    "replyTo",
    "subject",
    "unsubscribeUrl",
  ] as const)("refuse tout retour chariot dans %s", (field) =>
    expect(() => buildMime({ ...input, [field]: `${input[field]}\r\nX-Invalide: 1` })).toThrow()
  );

  it("refuse les destinations non HTTPS, relatives et ambiguës", () => {
    for (const url of [
      "http://example.test",
      "//example.test",
      "https://example.test\\.invalid",
      "https://caché@example.test",
    ]) {
      expect(httpsDestination(url)).toBeNull();
    }
    expect(httpsDestination("https://example.test/concert")).toBe("https://example.test/concert");
  });
});
