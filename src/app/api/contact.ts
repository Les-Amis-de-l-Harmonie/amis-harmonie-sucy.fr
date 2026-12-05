import { env } from "cloudflare:workers";

import { CONTACT_MESSAGES, isValidPhone } from "@/lib/contact/fields";
import { buildContactNotificationEmail, isValidReplyAddress } from "@/lib/contact/notification";
import { sendEmail } from "@/lib/email";
import { logger, getRequestLogContext } from "@/lib/logger";

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function jsonError(error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status: 400,
    headers: { "Content-Type": "application/json" },
  });
}

export async function handleContactSubmission(request: Request): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  try {
    const formData = await request.formData();
    const nom = field(formData, "nom");
    const prenom = field(formData, "prenom");
    const email = field(formData, "email");
    const telephone = field(formData, "telephone");
    const message = field(formData, "message");

    if (!nom || !prenom || !message) {
      return new Response("Missing required fields", { status: 400 });
    }
    if (!email && !telephone) return jsonError(CONTACT_MESSAGES.missingMeans);
    if (email && !isValidReplyAddress(email)) return jsonError(CONTACT_MESSAGES.invalidEmail);
    if (telephone && !isValidPhone(telephone)) return jsonError(CONTACT_MESSAGES.invalidPhone);

    // email est NOT NULL depuis 0001 : '' quand seul le téléphone est donné (migration 0021).
    await env.DB.prepare(
      "INSERT INTO contact_submissions (nom, prenom, email, telephone, message) VALUES (?, ?, ?, ?, ?)"
    )
      .bind(nom, prenom, email, telephone || null, message)
      .run();

    // Le message est déjà enregistré : un échec de la copie e-mail ne doit pas le faire échouer.
    const copy = await sendEmail(
      buildContactNotificationEmail({
        nom,
        prenom,
        email,
        telephone,
        message,
        receivedAt: new Date(),
      })
    );
    if (!copy.ok) {
      logger.error(
        "Copie e-mail du message de contact non envoyée",
        new Error(copy.error),
        getRequestLogContext(request)
      );
    }

    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    logger.error("Contact submission error:", error);
    return new Response("Internal server error", { status: 500 });
  }
}
