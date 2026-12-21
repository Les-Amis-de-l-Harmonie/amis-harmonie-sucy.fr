import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/** Schéma des réservations pour les tests : anciennes tables, puis les migrations génériques 0027 et 0028. */
export function applyReservationMigrations(database: DatabaseSync): void {
  for (const file of [
    "0015_create_free_reservations.sql",
    "0016_create_free_reservation_checkins.sql",
    "0027_generic_reservations_helloasso.sql",
    "0028_reservation_discount_codes.sql",
    "0029_reservation_booking_groups.sql",
  ]) {
    database.exec(readFileSync(`migrations/${file}`, "utf8"));
  }
}
