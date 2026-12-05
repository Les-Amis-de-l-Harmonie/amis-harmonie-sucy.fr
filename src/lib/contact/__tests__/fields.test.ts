import { describe, expect, it } from "vitest";
import { isValidPhone, phoneHref } from "../fields";

describe("isValidPhone", () => {
  it.each([
    "06 12 34 56 78",
    "0612345678",
    "+33 6 12 34 56 78",
    "01.45.90.00.00",
    "(01) 45-90-00-00",
  ])("accepte %s", (phone) => {
    expect(isValidPhone(phone)).toBe(true);
  });

  it.each(["", "12 34", "pas un numéro", "06 12 34 56 78 ext", "0612+345678", "1234567890123456"])(
    "refuse « %s »",
    (phone) => {
      expect(isValidPhone(phone)).toBe(false);
    }
  );
});

describe("phoneHref", () => {
  it("ne garde que les chiffres et le + initial", () => {
    expect(phoneHref(" +33 6 12-34.56 78 ")).toBe("tel:+33612345678");
    expect(phoneHref("06 12 34 56 78")).toBe("tel:0612345678");
  });
});
