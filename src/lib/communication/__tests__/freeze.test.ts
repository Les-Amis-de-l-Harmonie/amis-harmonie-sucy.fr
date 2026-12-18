// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freezeWave, unfreezeWave } from "../freeze";
import { frozenHash } from "../hash";
import { templateRegistry } from "../templates";
import { approveWave } from "../transitions";
import { testWave } from "../test-send";
import { AT, NOW, database, migration } from "./db";

let f: ReturnType<typeof database>;
let wave: number;
let campaign: number;
beforeEach(() => {
  f = database(true);
  campaign = f.campaign();
  f.variant(campaign);
  wave = f.wave(campaign);
});
afterEach(() => f.sqlite.close());

describe("gel des vagues", () => {
  it("rejoue 0022 deux fois, sans doublon ni changement des réglages", () => {
    f.sqlite.exec(migration());
    f.sqlite.exec(migration());
    expect(f.count("comm_operators")).toBe(1);
    expect(f.count("comm_settings")).toBe(1);
    expect(f.get("SELECT mode FROM comm_settings")?.mode).toBe("off");
  });

  it("refuse l’absence du lien de désinscription dans le texte ou le HTML", async () => {
    f.contact("a@example.test");
    for (const part of ["html", "text"] as const) {
      await expect(
        freezeWave(f.db, wave, 1, NOW, {
          ...templateRegistry,
          renderTemplate(key, input) {
            const result = templateRegistry.renderTemplate(key, input);
            return { ...result, [part]: result[part].replaceAll("{{unsubscribe_url}}", "") };
          },
        })
      ).rejects.toThrow(/désinscription/);
      expect(f.count("comm_wave_versions")).toBe(0);
    }
  });

  it("refuse tout marqueur de lien restant dans le texte ou le HTML", async () => {
    f.contact("a@example.test");
    for (const part of ["html", "text"] as const) {
      await expect(
        freezeWave(f.db, wave, 1, NOW, {
          ...templateRegistry,
          renderTemplate(key, input) {
            const result = templateRegistry.renderTemplate(key, input);
            return { ...result, [part]: result[part] + "{{link:inconnu}}" };
          },
        })
      ).rejects.toThrow(/lien/);
      expect(f.count("comm_sends")).toBe(0);
    }
  });

  it("refuse un public vide et les horaires absents, invalides ou inversés", async () => {
    await expect(freezeWave(f.db, wave, 1, NOW)).rejects.toThrow(/Aucun destinataire/);
    for (const date of [null, "2027-02-30T00:00:00.000Z", "2027-01-14T10:00:00.000Z"]) {
      f.exec("UPDATE comm_waves SET deadline_at=? WHERE id=?", date, wave);
      await expect(freezeWave(f.db, wave, 1, NOW)).rejects.toThrow(/échéance/);
    }
  });

  it("annule tout le gel quand une insertion échoue", async () => {
    f.contact("a@example.test");
    f.sqlite.exec(
      "CREATE TRIGGER refuse_file BEFORE INSERT ON comm_sends BEGIN SELECT RAISE(ABORT,'panne simulée'); END"
    );
    await expect(freezeWave(f.db, wave, 1, NOW)).rejects.toThrow(/panne simulée/);
    expect(f.get("SELECT status FROM comm_waves WHERE id=?", wave)?.status).toBe("draft");
    for (const table of ["comm_wave_versions", "comm_links", "comm_sends", "comm_audit"])
      expect(f.count(table)).toBe(0);
  });

  it("dédoublonne par priorité entre variantes et entre deux gels de vagues principales", async () => {
    f.exec("UPDATE comm_variants SET priority=2");
    const preferred = f.variant(campaign, 1, { tagsAny: ["club"] });
    f.contact("club@example.test", ["club"]);
    f.contact("public@example.test");
    const other = f.wave(campaign);
    const both = await Promise.allSettled([
      freezeWave(f.db, wave, 1, NOW),
      freezeWave(f.db, other, 1, NOW),
    ]);
    expect(both.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(f.count("comm_sends")).toBe(2);
    expect(
      f.get(`SELECT v.variant_id AS variant FROM comm_sends s JOIN comm_wave_versions v ON s.wave_version_id=v.id
      WHERE s.email_normalized='club@example.test'`)?.variant
    ).toBe(preferred);
    const pendingWave = Number(f.get("SELECT id FROM comm_waves WHERE status='draft'")?.id);
    f.contact("nouveau@example.test");
    await freezeWave(f.db, pendingWave, 1, NOW);
    expect(f.all("SELECT email_normalized FROM comm_sends WHERE wave_id=?", pendingWave)).toEqual([
      { email_normalized: "nouveau@example.test" },
    ]);
  });

  it("la relance ne contient que les adresses acceptées de sa vague mère terminée", async () => {
    f.contact("a@example.test");
    f.contact("b@example.test");
    await freezeWave(f.db, wave, 1, NOW);
    const child = f.wave(campaign, wave);
    await expect(freezeWave(f.db, child, 1, NOW)).rejects.toThrow(/départ/);
    f.exec("UPDATE comm_sends SET status='accepted' WHERE email_normalized='a@example.test'");
    f.exec("UPDATE comm_waves SET status='done' WHERE id=?", wave);
    await freezeWave(f.db, child, 1, NOW);
    expect(f.all("SELECT email_normalized FROM comm_sends WHERE wave_id=?", child)).toEqual([
      { email_normalized: "a@example.test" },
    ]);
  });

  it("change d’empreinte si on échange deux publics", async () => {
    const common = {
      waveId: 1,
      kind: "principale",
      parentWaveId: null,
      scheduledAt: AT,
      deadlineAt: AT,
      contentHashes: ["a", "b"],
    };
    const first = await frozenHash({
      ...common,
      recipients: [
        ["a@example.test", "a", 0],
        ["b@example.test", "b", 0],
      ],
    });
    expect(
      await frozenHash({
        ...common,
        recipients: [
          ["b@example.test", "b", 0],
          ["a@example.test", "a", 0],
        ],
      })
    ).toBe(first);
    expect(
      await frozenHash({
        ...common,
        recipients: [
          ["a@example.test", "b", 0],
          ["b@example.test", "a", 0],
        ],
      })
    ).not.toBe(first);
  });

  it("refuse l’approbation sans essai correspondant ou pour une empreinte différente", async () => {
    f.contact("a@example.test");
    const hash = await freezeWave(f.db, wave, 1, NOW);
    await expect(approveWave(f.db, wave, 1, hash, NOW)).rejects.toThrow();
    f.exec("UPDATE comm_settings SET mode='test'");
    await testWave(f.db, wave, 1, { clock: () => NOW });
    expect(f.get("SELECT frozen_hash,status FROM comm_test_sends")).toMatchObject({
      frozen_hash: hash,
      status: "accepted",
    });
    f.gmail();
    await expect(approveWave(f.db, wave, 1, hash, NOW)).rejects.toThrow();
    f.realTrial(wave);
    await expect(approveWave(f.db, wave, 1, "0".repeat(64), NOW)).rejects.toThrow();
    await approveWave(f.db, wave, 1, hash, NOW);
    expect(f.get("SELECT approved_hash,status FROM comm_waves WHERE id=?", wave)).toMatchObject({
      approved_hash: hash,
      status: "approved",
    });
    await unfreezeWave(f.db, wave, 1, NOW);
    expect(
      f.get("SELECT status,frozen_hash,tested_hash,approved_hash FROM comm_waves WHERE id=?", wave)
    ).toEqual({ status: "draft", frozen_hash: null, tested_hash: null, approved_hash: null });
    expect(f.count("comm_sends")).toBe(0);
    expect(f.count("comm_links")).toBe(0);
  });
});

describe("ordre d’envoi", () => {
  it("insère les destinataires par priorité de variante, puis par ancienneté du contact", async () => {
    f.exec("UPDATE comm_variants SET priority=2");
    f.variant(campaign, 1, { tagsAll: ["proche"] });
    f.contact("a@example.test");
    f.contact("b@example.test", ["proche"]);
    f.contact("c@example.test");
    f.contact("d@example.test", ["proche"]);
    await freezeWave(f.db, wave, 1, NOW);
    expect(
      f.all("SELECT email_normalized AS e FROM comm_sends ORDER BY id").map((row) => row.e)
    ).toEqual(["b@example.test", "d@example.test", "a@example.test", "c@example.test"]);
  });
});
