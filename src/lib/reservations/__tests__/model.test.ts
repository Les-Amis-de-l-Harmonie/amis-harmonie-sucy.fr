import { describe, expect, it } from "vitest";
import {
  computeDashboard,
  formatEuros,
  isEventOver,
  statusLabel,
  unitDiscountCents,
} from "../model";
import type { LedgerEntryView, RateView, ReservationView } from "../model";

function makeReservation(overrides: Partial<ReservationView> = {}): ReservationView {
  return {
    id: 1,
    origin: "admin",
    status: "active",
    paymentStatus: "paid",
    paymentMeans: null,
    rateId: null,
    rateLabel: null,
    unitPriceCents: 0,
    initialPriceCents: null,
    discountCode: null,
    partySize: 1,
    requesterName: null,
    lastName: "Dupont",
    firstName: "Camille",
    email: null,
    phone: null,
    partnerAssociation: null,
    danceClub: null,
    groupLabel: null,
    comment: null,
    helloassoOrderId: null,
    helloassoItemId: null,
    bookingId: null,
    statusLocked: false,
    reservedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    checkedIn: 0,
    ...overrides,
  };
}

describe("statusLabel", () => {
  it("affiche « Annulé (payé) » pour une réservation annulée et payée", () => {
    const reservation = makeReservation({ status: "cancelled", paymentStatus: "paid" });
    expect(statusLabel(reservation, { eventOver: false, checkinUsed: false })).toBe(
      "Annulé (payé)"
    );
  });

  it("affiche « Annulé » pour une réservation annulée non payée (y compris remboursée)", () => {
    const unpaid = makeReservation({ status: "cancelled", paymentStatus: "unpaid" });
    const refunded = makeReservation({ status: "cancelled", paymentStatus: "refunded" });
    expect(statusLabel(unpaid, { eventOver: false, checkinUsed: false })).toBe("Annulé");
    expect(statusLabel(refunded, { eventOver: false, checkinUsed: false })).toBe("Annulé");
  });

  it("affiche « À confirmer » pour une réservation en attente, quel que soit le paiement", () => {
    const reservation = makeReservation({ status: "pending", paymentStatus: "paid" });
    expect(statusLabel(reservation, { eventOver: true, checkinUsed: true })).toBe("À confirmer");
  });

  it("affiche « Absent » seulement après l'événement, si le pointage a été utilisé et la personne n'est pas arrivée", () => {
    const reservation = makeReservation({ status: "active", paymentStatus: "paid", checkedIn: 0 });
    expect(statusLabel(reservation, { eventOver: true, checkinUsed: true })).toBe("Absent");
    // Événement non passé : pas d'« Absent » même si le pointage est utilisé ailleurs.
    expect(statusLabel(reservation, { eventOver: false, checkinUsed: true })).toBe("Payé");
    // Pointage jamais utilisé pour cet événement : pas d'« Absent » après coup.
    expect(statusLabel(reservation, { eventOver: true, checkinUsed: false })).toBe("Payé");
    // Personne arrivée : jamais « Absent ».
    const arrived = makeReservation({ status: "active", paymentStatus: "paid", checkedIn: 1 });
    expect(statusLabel(arrived, { eventOver: true, checkinUsed: true })).toBe("Payé");
  });

  it("couvre les quatre états de paiement d'une réservation tenue", () => {
    const base = { status: "active" as const, eventOver: false, checkinUsed: false };
    expect(statusLabel(makeReservation({ ...base, paymentStatus: "paid" }), base)).toBe("Payé");
    expect(statusLabel(makeReservation({ ...base, paymentStatus: "offered" }), base)).toBe(
      "Offert"
    );
    expect(statusLabel(makeReservation({ ...base, paymentStatus: "none" }), base)).toBe("Réservé");
    expect(statusLabel(makeReservation({ ...base, paymentStatus: "unpaid" }), base)).toBe(
      "Non payé"
    );
    // paymentStatus « refunded » sur une réservation non annulée : jamais « Payé » par défaut.
    expect(statusLabel(makeReservation({ ...base, paymentStatus: "refunded" }), base)).toBe(
      "Non payé"
    );
  });
});

describe("unitDiscountCents", () => {
  it("renvoie 0 quand il n'y a pas de prix initial", () => {
    expect(unitDiscountCents({ initialPriceCents: null, unitPriceCents: 1000 })).toBe(0);
  });

  it("renvoie la différence entre le prix initial et le prix payé", () => {
    expect(unitDiscountCents({ initialPriceCents: 1500, unitPriceCents: 1200 })).toBe(300);
  });

  it("n'est jamais négative, même si le prix payé dépasse le prix initial", () => {
    expect(unitDiscountCents({ initialPriceCents: 1000, unitPriceCents: 1200 })).toBe(0);
  });
});

describe("isEventOver", () => {
  it("renvoie faux sans date de début", () => {
    expect(isEventOver(null)).toBe(false);
  });

  it("renvoie faux pour une date illisible", () => {
    expect(isEventOver("pas une date")).toBe(false);
  });

  it("devient vrai exactement 24 heures après le début, pas avant", () => {
    const startsAt = "2027-01-31T14:00:00+01:00";
    const start = Date.parse(startsAt);
    const justBefore = new Date(start + 24 * 60 * 60 * 1000 - 1);
    const exactly = new Date(start + 24 * 60 * 60 * 1000);
    const after = new Date(start + 25 * 60 * 60 * 1000);
    expect(isEventOver(startsAt, justBefore)).toBe(false);
    expect(isEventOver(startsAt, exactly)).toBe(true);
    expect(isEventOver(startsAt, after)).toBe(true);
  });
});

describe("formatEuros", () => {
  it("n'affiche pas de décimales pour un montant rond", () => {
    expect(formatEuros(2000)).toBe("20 €");
    expect(formatEuros(0)).toBe("0 €");
  });

  it("affiche les centimes pour un montant qui n'est pas un multiple de 100", () => {
    expect(formatEuros(1550)).toBe("15,50 €");
    expect(formatEuros(99)).toBe("0,99 €");
  });
});

describe("computeDashboard", () => {
  const rates: RateView[] = [
    {
      id: 1,
      label: "Adulte",
      priceCents: 1500,
      helloassoTierId: null,
      seats: 1,
      needsReview: false,
      sortOrder: 0,
      active: true,
    },
    {
      id: 2,
      label: "Enfant",
      priceCents: 500,
      helloassoTierId: null,
      seats: 1,
      needsReview: false,
      sortOrder: 10,
      active: true,
    },
    {
      id: 3,
      label: "Offert",
      priceCents: 0,
      helloassoTierId: null,
      seats: 1,
      needsReview: false,
      sortOrder: 20,
      active: true,
    },
  ];

  const reservations: ReservationView[] = [
    makeReservation({
      id: 1,
      status: "active",
      paymentStatus: "paid",
      paymentMeans: "card",
      rateId: 1,
      rateLabel: "Adulte",
      unitPriceCents: 1500,
      partySize: 2,
      requesterName: "Martin Dubois",
      lastName: "Martin",
      firstName: "Camille",
      groupLabel: "Table 1",
      checkedIn: 2,
    }),
    makeReservation({
      id: 2,
      status: "active",
      paymentStatus: "unpaid",
      paymentMeans: null,
      rateId: 1,
      rateLabel: "Adulte",
      unitPriceCents: 1500,
      partySize: 1,
      requesterName: "Martin Dubois",
      lastName: "Legrand",
      firstName: "Paul",
      groupLabel: "Table 1",
    }),
    makeReservation({
      id: 3,
      status: "active",
      paymentStatus: "paid",
      paymentMeans: "helloasso",
      rateId: 2,
      rateLabel: "Enfant",
      unitPriceCents: 500,
      partySize: 1,
      requesterName: "Sophie Petit",
      lastName: "Petit",
      firstName: "Sophie",
      groupLabel: "Table 2",
    }),
    makeReservation({
      id: 4,
      status: "cancelled",
      paymentStatus: "paid",
      paymentMeans: "card",
      rateId: 1,
      rateLabel: "Adulte",
      unitPriceCents: 1500,
      partySize: 1,
      requesterName: "Isabelle Roux",
      lastName: "Roux",
      firstName: "Isabelle",
    }),
    makeReservation({
      id: 5,
      status: "active",
      paymentStatus: "offered",
      paymentMeans: null,
      rateId: 3,
      rateLabel: "Offert",
      unitPriceCents: 0,
      partySize: 1,
      requesterName: "Julie Blanc",
      lastName: "Blanc",
      firstName: "Julie",
    }),
    makeReservation({
      id: 6,
      status: "pending",
      paymentStatus: "unpaid",
      paymentMeans: null,
      rateId: 2,
      rateLabel: "Enfant",
      unitPriceCents: 500,
      partySize: 1,
      requesterName: "Marc Noir",
      lastName: "Noir",
      firstName: "Marc",
    }),
  ];

  const ledger: LedgerEntryView[] = [
    {
      id: 1,
      kind: "income",
      category: "Bar",
      label: "Bar",
      amountCents: 2000,
      paymentMeans: "cash",
      entryDate: "2027-01-31",
      note: null,
    },
    {
      id: 2,
      kind: "expense",
      category: "Salle",
      label: "Location de la salle",
      amountCents: 6000,
      paymentMeans: null,
      entryDate: "2027-01-31",
      note: null,
    },
  ];

  it("calcule places, taux de remplissage, encaissé par moyen, reste à encaisser, prix moyen, résultat et seuil de rentabilité", () => {
    const dashboard = computeDashboard({
      capacity: 10,
      reservations,
      rates,
      ledger,
      eventOver: false,
    });

    expect(dashboard.reservedPlaces).toBe(6);
    expect(dashboard.pendingPlaces).toBe(1);
    expect(dashboard.offeredPlaces).toBe(1);
    expect(dashboard.remainingPlaces).toBe(4);
    expect(dashboard.fillRate).toBe(60);

    // L'encaissé compte aussi une réservation annulée mais payée et non remboursée.
    expect(dashboard.paidByMeans).toEqual({ helloasso: 500, card: 4500, cash: 0, check: 0 });
    expect(dashboard.paidCents).toBe(5000);
    expect(dashboard.onlineCents).toBe(500);
    expect(dashboard.onSiteCents).toBe(4500);

    expect(dashboard.dueCents).toBe(2000);
    expect(dashboard.averagePriceCents).toBe(917);

    expect(dashboard.otherIncomeCents).toBe(2000);
    expect(dashboard.expenseCents).toBe(6000);
    expect(dashboard.resultCents).toBe(1000);
    expect(dashboard.breakEvenPlaces).toBe(5);

    expect(dashboard.checkedIn).toBe(2);

    expect(dashboard.byRate).toEqual([
      { label: "Adulte", places: 3, amountCents: 4500, discountedPlaces: 0, discountCents: 0 },
      { label: "Enfant", places: 2, amountCents: 1000, discountedPlaces: 0, discountCents: 0 },
      { label: "Offert", places: 1, amountCents: 0, discountedPlaces: 0, discountCents: 0 },
    ]);

    expect(dashboard.byStatus).toEqual([
      { label: "Payé", reservations: 2, places: 3 },
      { label: "Non payé", reservations: 1, places: 1 },
      { label: "À confirmer", reservations: 1, places: 1 },
      { label: "Offert", reservations: 1, places: 1 },
      { label: "Annulé (payé)", reservations: 1, places: 1 },
    ]);

    expect(dashboard.byRequester.map((requester) => requester.name)).toEqual([
      "Isabelle Roux",
      "Julie Blanc",
      "Marc Noir",
      "Martin Dubois",
      "Sophie Petit",
    ]);
    expect(dashboard.byRequester.find((requester) => requester.name === "Martin Dubois")).toEqual({
      name: "Martin Dubois",
      places: 3,
      paidCents: 3000,
      dueCents: 1500,
      byMeans: { helloasso: 0, card: 3000, cash: 0, check: 0 },
    });
    // L'annulée payée reste visible par demandeur (encaissé), sans occuper de place.
    expect(dashboard.byRequester.find((requester) => requester.name === "Isabelle Roux")).toEqual({
      name: "Isabelle Roux",
      places: 0,
      paidCents: 1500,
      dueCents: 0,
      byMeans: { helloasso: 0, card: 1500, cash: 0, check: 0 },
    });

    expect(dashboard.byGroup).toEqual([
      { label: "Table 1", places: 3, people: ["Martin Camille (2)", "Legrand Paul"] },
      { label: "Table 2", places: 1, people: ["Petit Sophie"] },
    ]);
  });

  it("renvoie une capacité et un taux de remplissage nuls quand la capacité est inconnue", () => {
    const dashboard = computeDashboard({
      capacity: null,
      reservations: [reservations[0]],
      rates,
      ledger: [],
      eventOver: false,
    });
    expect(dashboard.capacity).toBeNull();
    expect(dashboard.remainingPlaces).toBeNull();
    expect(dashboard.fillRate).toBeNull();
  });

  it("le seuil de rentabilité est nul sans dépense et indéterminé sans prix moyen", () => {
    const noExpense = computeDashboard({
      capacity: 10,
      reservations: [],
      rates,
      ledger: [],
      eventOver: false,
    });
    expect(noExpense.breakEvenPlaces).toBe(0);

    const free = computeDashboard({
      capacity: 10,
      reservations: [
        makeReservation({
          status: "active",
          paymentStatus: "offered",
          rateId: 3,
          rateLabel: "Offert",
          unitPriceCents: 0,
          partySize: 1,
        }),
      ],
      rates,
      ledger: [
        {
          id: 1,
          kind: "expense",
          category: "Salle",
          label: "Salle",
          amountCents: 1000,
          paymentMeans: null,
          entryDate: null,
          note: null,
        },
      ],
      eventOver: false,
    });
    expect(free.averagePriceCents).toBe(0);
    expect(free.breakEvenPlaces).toBeNull();
  });

  it("n'entre dans byDiscountCode, discountedPlaces, discountCents et byRate[].discountedPlaces que si la réduction est réelle (> 0), exclut les annulées et classe le code sans réduction en dernier", () => {
    const discounted: ReservationView[] = [
      makeReservation({
        id: 101,
        status: "active",
        paymentStatus: "paid",
        paymentMeans: "card",
        rateId: 1,
        rateLabel: "Adulte",
        unitPriceCents: 1200,
        initialPriceCents: 1500,
        discountCode: "PROMO10",
        partySize: 1,
      }),
      makeReservation({
        id: 102,
        status: "active",
        paymentStatus: "paid",
        paymentMeans: "card",
        rateId: 1,
        rateLabel: "Adulte",
        unitPriceCents: 1200,
        initialPriceCents: 1500,
        // Même code, casse différente : regroupé avec la réservation précédente.
        discountCode: "PROMO10",
        partySize: 1,
      }),
      makeReservation({
        id: 103,
        status: "active",
        paymentStatus: "unpaid",
        paymentMeans: null,
        rateId: 2,
        rateLabel: "Enfant",
        unitPriceCents: 400,
        initialPriceCents: 500,
        // Réduction sans code : classée à part, en dernier.
        discountCode: null,
        partySize: 1,
      }),
      makeReservation({
        id: 104,
        // Annulée : exclue des réductions et des places.
        status: "cancelled",
        paymentStatus: "paid",
        paymentMeans: "card",
        rateId: 1,
        rateLabel: "Adulte",
        unitPriceCents: 1200,
        initialPriceCents: 1500,
        discountCode: "PROMO10",
        partySize: 1,
      }),
      makeReservation({
        id: 105,
        // Pas de réduction : prix payé égal au prix initial, aucun code.
        status: "active",
        paymentStatus: "paid",
        paymentMeans: "helloasso",
        rateId: 2,
        rateLabel: "Enfant",
        unitPriceCents: 500,
        initialPriceCents: 500,
        discountCode: null,
        partySize: 2,
      }),
      makeReservation({
        id: 106,
        // Code promo présent mais sans effet sur le prix : ne compte pas comme réduction.
        status: "active",
        paymentStatus: "paid",
        paymentMeans: "card",
        rateId: 1,
        rateLabel: "Adulte",
        unitPriceCents: 1500,
        initialPriceCents: 1500,
        discountCode: "SANSEFFET",
        partySize: 1,
      }),
    ];

    const dashboard = computeDashboard({
      capacity: null,
      reservations: discounted,
      rates,
      ledger: [],
      eventOver: false,
    });

    expect(dashboard.byDiscountCode).toEqual([
      { code: "PROMO10", places: 2, discountCents: 600 },
      { code: null, places: 1, discountCents: 100 },
    ]);
    expect(dashboard.discountedPlaces).toBe(3);
    expect(dashboard.discountCents).toBe(700);

    const adulte = dashboard.byRate.find((line) => line.label === "Adulte");
    // Places : 101, 102, 106 (104 annulée exclue) ; seules 101 et 102 sont à prix réduit.
    expect(adulte).toMatchObject({ places: 3, discountedPlaces: 2, discountCents: 600 });
    const enfant = dashboard.byRate.find((line) => line.label === "Enfant");
    expect(enfant).toMatchObject({ places: 3, discountedPlaces: 1, discountCents: 100 });

    // Les recettes restent calculées sur le prix payé, jamais sur le prix initial.
    expect(adulte?.amountCents).toBe(3900);
  });

  it("regroupe un même code promo sous un libellé en majuscules quand il apparaît avec des casses différentes, quel que soit l'ordre", () => {
    const makeLine = (codes: [string, string]): ReservationView[] =>
      codes.map((discountCode, index) =>
        makeReservation({
          id: index + 1,
          status: "active",
          paymentStatus: "paid",
          paymentMeans: "card",
          rateId: 1,
          rateLabel: "Adulte",
          unitPriceCents: 1200,
          initialPriceCents: 1500,
          discountCode,
          partySize: 1,
        })
      );

    const forward = computeDashboard({
      capacity: null,
      reservations: makeLine(["Essai5", "essai5"]),
      rates,
      ledger: [],
      eventOver: false,
    });
    expect(forward.byDiscountCode).toEqual([{ code: "ESSAI5", places: 2, discountCents: 600 }]);

    const backward = computeDashboard({
      capacity: null,
      reservations: makeLine(["essai5", "Essai5"]),
      rates,
      ledger: [],
      eventOver: false,
    });
    expect(backward.byDiscountCode).toEqual([{ code: "ESSAI5", places: 2, discountCents: 600 }]);
  });

  it("garde la casse d'origine d'un code promo toujours écrit de la même façon", () => {
    const reservations: ReservationView[] = [1, 2].map((id) =>
      makeReservation({
        id,
        status: "active",
        paymentStatus: "paid",
        paymentMeans: "card",
        rateId: 1,
        rateLabel: "Adulte",
        unitPriceCents: 1200,
        initialPriceCents: 1500,
        discountCode: "Promo-Fidele",
        partySize: 1,
      })
    );
    const dashboard = computeDashboard({
      capacity: null,
      reservations,
      rates,
      ledger: [],
      eventOver: false,
    });
    expect(dashboard.byDiscountCode).toEqual([
      { code: "Promo-Fidele", places: 2, discountCents: 600 },
    ]);
  });
});
