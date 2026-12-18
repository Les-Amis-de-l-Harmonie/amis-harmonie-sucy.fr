import { describe, expect, it } from "vitest";
import { csvResponse } from "../http";

const BOM = String.fromCharCode(0xfeff);

async function csvText(rows: Array<Array<string | number | null>>): Promise<string> {
  const response = csvResponse(rows, "export.csv");
  const text = await response.text();
  return text.startsWith(BOM) ? text.slice(BOM.length) : text;
}

describe("csvResponse — neutralisation des formules", () => {
  it("ne préfixe pas d'apostrophe un montant négatif", async () => {
    const text = await csvText([["Montant"], ["-470,00"]]);
    expect(text).toContain("-470,00");
    expect(text).not.toContain("'-470,00");
  });

  it("préfixe toujours d'une apostrophe une formule, même négative ou textuelle", async () => {
    const text = await csvText([["Libellé"], ["-cmd"], ["=1+1"], ["+1"], ["@SUM(A1)"]]);
    expect(text).toContain("'-cmd");
    expect(text).toContain("'=1+1");
    expect(text).toContain("'+1");
    expect(text).toContain("'@SUM(A1)");
  });
});
