import { logger } from "@/lib/logger";

export const PRESENCE_CRON = "0 9 * * *";
export const CAMPAIGNS_CRON = "*/5 * * * *";
/** Lecture périodique de l'API HelloAsso (src/lib/helloasso/sync.ts). */
export const HELLOASSO_SYNC_CRON = "*/10 * * * *";

export async function routeScheduled(
  cron: string,
  presence: () => Promise<unknown>,
  campaigns: () => Promise<unknown>,
  helloasso?: () => Promise<unknown>
): Promise<void> {
  switch (cron) {
    case PRESENCE_CRON:
      try {
        await presence();
      } catch (error) {
        logger.error("Échec de la tâche programmée des rappels de présence :", error);
      }
      break;
    case CAMPAIGNS_CRON:
      try {
        await campaigns();
      } catch {
        logger.error("Échec de la tâche programmée Communication.");
      }
      break;
    case HELLOASSO_SYNC_CRON:
      try {
        await helloasso?.();
      } catch {
        logger.error("Échec de la tâche programmée HelloAsso.");
      }
      break;
    default:
      logger.error("Expression cron inconnue.", undefined, { cron });
  }
}
