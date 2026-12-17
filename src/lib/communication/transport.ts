import { newToken } from "./tokens";

export type MailResult =
  | { kind: "accepted"; messageId: string | null }
  | { kind: "quota" | "auth" | "refused" | "content" | "uncertain"; code: string };

export interface MailTransport {
  send(input: {
    raw: string;
    accessToken: string | null;
    signal: ReturnType<typeof globalThis.AbortSignal.timeout>;
  }): Promise<MailResult>;
}

export class SimulatedTransport implements MailTransport {
  async send(): Promise<MailResult> {
    return { kind: "accepted", messageId: `simulated-${newToken()}` };
  }
}

/** La phase A ne possède ni connexions Gmail ni transport réel. */
export const disabledCampaignTransport: MailTransport = {
  async send() {
    return { kind: "auth", code: "gmail_not_connected" };
  },
};

const quotaReasons = new Set(["rateLimitExceeded", "userRateLimitExceeded", "dailyLimitExceeded"]);

/** L'adaptateur Gmail fournit le motif structuré ; aucun message brut n'est persisté. */
export function classifyGmail(input: {
  status?: number;
  reasons?: readonly string[];
  invalidRecipient?: boolean;
  invalidGrant?: boolean;
  messageId?: string | null;
}): MailResult {
  const { status, reasons = [], invalidRecipient, invalidGrant, messageId } = input;
  if (status !== undefined && status >= 200 && status < 300)
    return { kind: "accepted", messageId: messageId ?? null };
  if (status === 429 || (status === 403 && reasons.some((reason) => quotaReasons.has(reason)))) {
    return { kind: "quota", code: "gmail_quota" };
  }
  if (status === 401 || status === 403 || invalidGrant || reasons.includes("invalid_grant")) {
    return { kind: "auth", code: "gmail_auth" };
  }
  if (status === 400)
    return invalidRecipient
      ? { kind: "refused", code: "invalid_recipient" }
      : { kind: "content", code: "gmail_bad_request" };
  return {
    kind: "uncertain",
    code: status === undefined ? "transport_uncertain" : `gmail_${status}`,
  };
}

export async function sendWithTimeout(
  transport: MailTransport,
  raw: string,
  accessToken: string | null
): Promise<MailResult> {
  const signal = globalThis.AbortSignal.timeout(20_000);
  const timeout = { kind: "uncertain", code: "transport_timeout" } as const;
  let onAbort: (() => void) | undefined;
  const deadline = new Promise<MailResult>((resolve) => {
    onAbort = () => resolve(timeout);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([transport.send({ raw, accessToken, signal }), deadline]);
  } catch (error) {
    return signal.aborted || (error instanceof Error && error.name === "TimeoutError")
      ? timeout
      : { kind: "uncertain", code: "transport_uncertain" };
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
