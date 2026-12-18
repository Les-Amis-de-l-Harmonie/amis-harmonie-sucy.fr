import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

/** Schéma des réservations pour les tests : anciennes tables, puis la migration générique 0027. */
export function applyReservationMigrations(database: DatabaseSync): void {
  for (const file of [
    "0015_create_free_reservations.sql",
    "0016_create_free_reservation_checkins.sql",
    "0027_generic_reservations_helloasso.sql",
  ]) {
    database.exec(readFileSync(`migrations/${file}`, "utf8"));
  }
}
