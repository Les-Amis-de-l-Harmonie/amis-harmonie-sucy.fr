import { describe, expect, it } from "vitest";
import {
  addDays,
  buildQuery,
  formatDateTime,
  isoToParisFields,
  parisToIso,
  percent,
  shortHash,
} from "../communication-client";
import { monthGrid } from "../CalendarPage";

describe("dates de Paris", () => {
  it("convertit une heure d'hiver en UTC (UTC+1)", () => {
    expect(parisToIso("2027-01-15", "10:00")).toBe("2027-01-15T09:00:00.000Z");
  });

  it("convertit une heure d'été en UTC (UTC+2)", () => {
    expect(parisToIso("2027-07-14", "10:00")).toBe("2027-07-14T08:00:00.000Z");
  });

  it("gère le jour du passage à l'heure d'été (28 mars 2027)", () => {
    expect(parisToIso("2027-03-28", "01:30")).toBe("2027-03-28T00:30:00.000Z");
    expect(parisToIso("2027-03-28", "10:00")).toBe("2027-03-28T08:00:00.000Z");
  });

  it("refuse une saisie incomplète", () => {
    expect(parisToIso("", "10:00")).toBeNull();
    expect(parisToIso("2027-01-15", "")).toBeNull();
  });

  it("relit en heure de Paris ce qu'il a écrit en UTC", () => {
    const iso = parisToIso("2027-10-31", "08:15");
    expect(isoToParisFields(iso)).toEqual({ date: "2027-10-31", time: "08:15" });
  });

  it("affiche une date lisible en français", () => {
    expect(formatDateTime("2026-09-30T08:00:00Z")).toBe("mercredi 30 septembre 2026 à 10:00");
    expect(formatDateTime(null)).toBe("—");
  });

  it("ajoute des jours sans dépendre du fuseau", () => {
    expect(addDays("2027-02-27", 2)).toBe("2027-03-01");
  });
});

describe("outils d'affichage", () => {
  it("construit une requête sans les valeurs vides", () => {
    expect(buildQuery({ q: "dupont", tag: "", page: 2, dryRun: true, x: undefined })).toBe(
      "?q=dupont&page=2&dryRun=1"
    );
    expect(buildQuery({ q: "" })).toBe("");
  });

  it("raccourcit une empreinte", () => {
    expect(shortHash("abcdef0123456789")).toBe("abcdef01");
    expect(shortHash(null)).toBe("—");
  });

  it("calcule un pourcentage et évite la division par zéro", () => {
    expect(percent(1, 4)).toBe("25 %");
    expect(percent(1, 0)).toBe("—");
  });

  it("dessine des semaines entières du lundi au dimanche", () => {
    const grid = monthGrid(2027, 3); // mars 2027 commence un lundi
    expect(grid[0]).toBe("2027-03-01");
    expect(grid).toHaveLength(35);
    expect(grid[grid.length - 1]).toBe("2027-04-04");
    expect(monthGrid(2027, 5)[0]).toBe("2027-04-26");
  });
});
