import { MARKER_PREFERENCES, MARKER_UNSUBSCRIBE } from "./types";

export const FOOTER_TEXT = [
  "Vous recevez ce message parce que vous avez accepté de recevoir les invitations des Amis de l’Harmonie.",
  `Se désinscrire : ${MARKER_UNSUBSCRIBE}`,
  `Gérer mes préférences : ${MARKER_PREFERENCES}`,
  "Nos e-mails contiennent une image invisible qui nous indique s’ils ont été ouverts. Vous pouvez refuser cette mesure dans « Gérer mes préférences ».",
].join("\n");
