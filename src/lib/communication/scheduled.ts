import { logger } from "@/lib/logger";

export const PRESENCE_CRON = "0 9 * * *";
export const CAMPAIGNS_CRON = "*/5 * * * *";

export async function routeScheduled(
  cron: string,
  presence: () => Promise<unknown>,
  campaigns: () => Promise<unknown>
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
    default:
      logger.error("Expression cron inconnue.", undefined, { cron });
  }
}
