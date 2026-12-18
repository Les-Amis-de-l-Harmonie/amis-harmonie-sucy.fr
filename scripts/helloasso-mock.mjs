#!/usr/bin/env node
/**
 * API HelloAsso simulée, pour les essais locaux (aucune donnée réelle, tout est inventé).
 *
 *   node scripts/helloasso-mock.mjs [--port 8787] [--orders 12]
 *
 * Puis dans `.dev.vars` : HELLOASSO_API_BASE=http://localhost:8787, HELLOASSO_CLIENT_ID=mock,
 * HELLOASSO_CLIENT_SECRET=mock, HELLOASSO_TOKEN_KEY=<32 octets en base64>.
 *
 * Reproduit ce que le site lit : jetons OAuth2 (rotation du jeton de rafraîchissement, 401 sans
 * jeton valide), commandes paginées par `continuationToken`, paiements, formulaires et tarifs.
 * Pilotage des scénarios (POST) :
 *   /_mock/order   {"tickets": 2, "tier": 101}   nouvelle commande payée
 *   /_mock/order   {"tickets": 2, "promo": "ESSAI5", "discount": 500}   avec code promo
 *   /_mock/refund  {"orderId": 5001}             remboursement complet de la commande
 *   /_mock/cashout {"orderId": 5001}             paiement versé sur le compte bancaire
 *   /_mock/expire                                 invalide tous les jetons d'accès
 * GET /_mock/state : compteurs (appels, jetons émis).
 */
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { URL, URLSearchParams } from "node:url";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? Number(args[index + 1]) : fallback;
};
const PORT = option("port", 8787);
const INITIAL_ORDERS = option("orders", 12);

const ORGANIZATION = "les-amis-de-l-harmonie";
const FORMS = [
  {
    formSlug: "the-dansant-2027-sucy-en-brie",
    formType: "Event",
    title: "Thé Dansant 2027 (essai)",
    state: "Public",
    url: "https://www.helloasso.com/associations/exemple/evenements/essai",
    tiers: [
      { id: 101, label: "Plein tarif", price: 1500, tierType: "Registration" },
      { id: 102, label: "Adhérent partenaire", price: 1200, tierType: "Registration" },
      { id: 103, label: "Don libre", price: 500, tierType: "Donation" },
    ],
  },
  {
    formSlug: "adhesion-essai",
    formType: "Membership",
    title: "Adhésion (essai)",
    state: "Public",
    url: "https://www.helloasso.com/associations/exemple/adhesions/essai",
    tiers: [{ id: 201, label: "Adhésion", price: 2000, tierType: "Membership" }],
  },
];

const FIRST = ["Alix", "Camille", "Dominique", "Sacha", "Morgan", "Claude", "Lou", "Charlie"];
const LAST = ["Essai", "Fictif", "Exemple", "Demo", "Test", "Modele", "Factice", "Specimen"];

const orders = [];
const accessTokens = new Map();
const refreshTokens = new Set();
const counters = {
  tokenCalls: 0,
  clientCredentials: 0,
  refreshes: 0,
  apiCalls: 0,
  unauthorized: 0,
};
let nextOrder = 5001;
let nextItem = 70001;
let nextPayment = 90001;
let nextRefund = 30001;
let nextCashOut = 400;
let clock = Date.parse("2026-12-01T09:00:00Z");

function tick(minutes = 37) {
  clock += minutes * 60_000;
  return new Date(clock).toISOString();
}

function person(seed) {
  return { firstName: FIRST[seed % FIRST.length], lastName: LAST[(seed * 3) % LAST.length] };
}

function addOrder({ tickets = 2, tier = 101, form = FORMS[0], promo = null, discount = 0 } = {}) {
  const id = nextOrder++;
  const date = tick();
  const payer = person(id);
  const tierInfo = form.tiers.find((item) => item.id === tier) ?? form.tiers[0];
  const items = [];
  for (let index = 0; index < tickets; index += 1) {
    const itemId = nextItem++;
    items.push({
      id: itemId,
      name: tierInfo.label,
      tierId: tierInfo.id,
      type: tierInfo.tierType,
      state: "Processed",
      amount: tierInfo.price - discount,
      initialAmount: tierInfo.price,
      ...(discount > 0 ? { discount: { code: promo, amount: discount } } : {}),
      priceCategory: "Fixed",
      user: person(itemId),
      qrCode: `MOCK-${itemId}`,
      customFields: [
        { name: "Email", answer: `participant${itemId}@exemple.test` },
        { name: "Téléphone", answer: `06000${String(itemId).slice(-5)}` },
        ...(index === 0 ? [{ name: "Nom de votre club de danse", answer: "Club d'essai" }] : []),
      ],
    });
  }
  const total = items.reduce((sum, item) => sum + item.amount, 0);
  const order = {
    id,
    date,
    formSlug: form.formSlug,
    formType: form.formType,
    organizationSlug: ORGANIZATION,
    amount: { total, vat: 0, discount: discount * tickets },
    payer: {
      ...payer,
      email: `payeur${id}@exemple.test`,
      // Champs que le site ne doit jamais enregistrer.
      address: "1 rue de l'Essai",
      city: "Ville-Essai",
      dateOfBirth: "1970-01-01T00:00:00+01:00",
    },
    items,
    payments: [
      {
        id: nextPayment++,
        amount: total,
        amountTip: 150,
        date,
        state: "Authorized",
        paymentMeans: "Card",
        installmentNumber: 1,
        cashOutState: "MoneyIn",
        paymentReceiptUrl: `https://www.helloasso.com/essai/recu/${id}`,
        meta: { createdAt: date, updatedAt: date },
        refundOperations: [],
      },
    ],
    meta: { createdAt: date, updatedAt: date },
  };
  orders.push(order);
  return order;
}

for (let index = 0; index < INITIAL_ORDERS; index += 1) {
  if (index % 6 === 5) addOrder({ tickets: 1, tier: 201, form: FORMS[1] });
  else
    addOrder({
      tickets: (index % 3) + 1,
      tier: index % 4 === 0 ? 102 : index % 5 === 4 ? 103 : 101,
    });
}

function send(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(payload);
}

function readBody(request) {
  return new Promise((resolve) => {
    let data = "";
    request.on("data", (chunk) => (data += chunk));
    request.on("end", () => resolve(data));
  });
}

function issueTokens() {
  const access = `access-${randomUUID()}`;
  const refresh = `refresh-${randomUUID()}`;
  accessTokens.set(access, Date.now() + 1800_000);
  refreshTokens.add(refresh);
  return { access_token: access, refresh_token: refresh, token_type: "bearer", expires_in: 1799 };
}

/** Pagination comme HelloAsso : jeton de continuation toujours renvoyé, la fin est une page vide. */
function page(list, url) {
  const size = Math.min(100, Math.max(1, Number(url.searchParams.get("pageSize")) || 20));
  const offset = Number((url.searchParams.get("continuationToken") ?? "o0").slice(1)) || 0;
  const data = list.slice(offset, offset + size);
  return {
    data,
    pagination: {
      pageSize: size,
      totalCount: -1,
      pageIndex: 1,
      totalPages: -1,
      continuationToken: `o${offset + data.length}`,
    },
  };
}

function paymentsList() {
  return orders.flatMap((order) =>
    order.payments.map((payment) => ({
      ...payment,
      order: { id: order.id, formSlug: order.formSlug, formType: order.formType, date: order.date },
      payer: order.payer,
    }))
  );
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
  const path = url.pathname;

  if (path === "/oauth2/token" && request.method === "POST") {
    counters.tokenCalls += 1;
    const form = new URLSearchParams(await readBody(request));
    if (form.get("grant_type") === "refresh_token") {
      const token = form.get("refresh_token") ?? "";
      // Rotation : un jeton de rafraîchissement ne sert qu'une fois.
      if (!refreshTokens.delete(token)) return send(response, 400, { error: "invalid_grant" });
      counters.refreshes += 1;
      return send(response, 200, issueTokens());
    }
    if (
      form.get("grant_type") === "client_credentials" &&
      form.get("client_id") &&
      form.get("client_secret")
    ) {
      counters.clientCredentials += 1;
      return send(response, 200, issueTokens());
    }
    return send(response, 400, { error: "invalid_client" });
  }

  if (path.startsWith("/_mock/")) {
    const body = request.method === "POST" ? JSON.parse((await readBody(request)) || "{}") : {};
    if (path === "/_mock/state") {
      return send(response, 200, { ...counters, orders: orders.length });
    }
    if (path === "/_mock/expire") {
      accessTokens.clear();
      return send(response, 200, { success: true });
    }
    if (path === "/_mock/order") {
      const order = addOrder({
        tickets: body.tickets ?? 2,
        tier: body.tier ?? 101,
        promo: typeof body.promo === "string" ? body.promo : null,
        discount: Number.isInteger(body.discount) && body.discount > 0 ? body.discount : 0,
      });
      return send(response, 201, { orderId: order.id, items: order.items.length });
    }
    const order = orders.find((item) => item.id === Number(body.orderId));
    if (!order) return send(response, 404, { error: "commande inconnue" });
    const now = tick(5);
    if (path === "/_mock/refund") {
      for (const payment of order.payments) {
        payment.state = "Refunded";
        payment.cashOutState = "Refunded";
        payment.meta.updatedAt = now;
        payment.refundOperations.push({
          id: nextRefund++,
          amount: payment.amount,
          amountTip: 0,
          status: "PROCESSED",
          meta: { createdAt: now, updatedAt: now },
        });
      }
      for (const item of order.items) item.state = "Canceled";
      order.meta.updatedAt = now;
      return send(response, 200, { success: true });
    }
    if (path === "/_mock/cashout") {
      const cashOut = nextCashOut++;
      for (const payment of order.payments) {
        payment.cashOutState = "CashedOut";
        payment.idCashOut = cashOut;
        payment.cashOutDate = now;
        payment.meta.updatedAt = now;
      }
      return send(response, 200, { success: true, cashOutId: cashOut });
    }
    return send(response, 404, { error: "inconnu" });
  }

  if (!path.startsWith("/v5/")) return send(response, 404, { message: "Not found" });
  counters.apiCalls += 1;
  const bearer = (request.headers.authorization ?? "").replace(/^Bearer /, "");
  const expiry = accessTokens.get(bearer);
  if (!expiry || expiry < Date.now()) {
    counters.unauthorized += 1;
    return send(response, 401, { message: "Unauthorized" });
  }

  const base = `/v5/organizations/${ORGANIZATION}`;
  if (path === `${base}/orders`) {
    const from = url.searchParams.get("from");
    const list = orders
      .filter((order) => !from || Date.parse(order.date) >= Date.parse(from))
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
    if (url.searchParams.get("sortOrder") === "Desc") list.reverse();
    return send(response, 200, page(list, url));
  }
  if (path === `${base}/payments`) {
    const list = paymentsList().sort(
      (a, b) => Date.parse(b.meta.updatedAt) - Date.parse(a.meta.updatedAt)
    );
    if (url.searchParams.get("sortOrder") === "Asc") list.reverse();
    return send(response, 200, page(list, url));
  }
  if (path === `${base}/forms`) {
    return send(
      response,
      200,
      page(
        FORMS.map((form) => ({ ...form, tiers: undefined })),
        url
      )
    );
  }
  const formMatch = path.match(new RegExp(`^${base}/forms/([^/]+)/([^/]+)/public$`));
  if (formMatch) {
    const form = FORMS.find(
      (item) => item.formType === formMatch[1] && item.formSlug === formMatch[2]
    );
    return form ? send(response, 200, form) : send(response, 404, { message: "Not found" });
  }
  const orderMatch = path.match(/^\/v5\/orders\/(\d+)$/);
  if (orderMatch) {
    const order = orders.find((item) => item.id === Number(orderMatch[1]));
    return order ? send(response, 200, order) : send(response, 404, { message: "Not found" });
  }
  return send(response, 404, { message: "Not found" });
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(
    `API HelloAsso simulée sur http://localhost:${PORT} (${orders.length} commandes fictives)\n`
  );
});
