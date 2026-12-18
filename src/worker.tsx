import { render, route, layout } from "rwsdk/router";
import { defineApp } from "rwsdk/worker";
import { env } from "cloudflare:workers";
import type { InfoSettings, OutingSettings, Video } from "@/db/types";
import { PUBLIC_EVENTS_API_QUERY, type PublicEventRow } from "@/lib/public-events";

import { Document } from "@/app/Document";
import { Layout } from "@/app/Layout";
import { setCommonHeaders } from "@/app/headers";
import {
  handleCampaignClick,
  handleCampaignOpen,
  handleCampaignPreferences,
  handleCampaignRelay,
  handleCampaignUnsubscribe,
} from "@/app/api/communication-public";
import { Home } from "@/app/pages/Home";
import { TheDansant } from "@/app/pages/TheDansant";
import { SucyDansant2027 } from "@/app/pages/SucyDansant2027";
import { RencontreHarmonies2026 } from "@/app/pages/RencontreHarmonies2026";
import { Billetterie } from "@/app/pages/Billetterie";
import { About } from "@/app/pages/About";
import { Harmonie } from "@/app/pages/Harmonie";
import { Partenaires } from "@/app/pages/Partenaires";
import { Contact } from "@/app/pages/Contact";
import { Videos } from "@/app/pages/Videos";
import { Publications } from "@/app/pages/Publications";
import { LivreOr } from "@/app/pages/LivreOr";
import { Adhesion } from "@/app/pages/Adhesion";
import { Legal } from "@/app/pages/Legal";
import { handleContactSubmission } from "@/app/api/contact";
import { handleGuestbookSubmission } from "@/app/api/guestbook";
import { handleReservationSubmission } from "@/app/api/reservations";
import { handleReservationStatsApi } from "@/app/api/reservations-stats";
import { handleReservationsAdminApi } from "@/app/api/admin/reservations";
import { handleReservationCheckinsApi } from "@/app/api/admin/reservation-checkins";
import { handleReservationEventsApi } from "@/app/api/admin/reservation-events";
import { handleHelloAssoAdminApi } from "@/app/api/admin/helloasso";
import {
  handleMagicLinkRequest,
  handleMagicLinkVerify,
  handleMagicLinkVerifyGet,
  handleLogout,
  resolveMusicianIdentity,
  verifySession,
} from "@/app/api/auth";
import { handleIdeasApi } from "@/app/api/admin/ideas";
import { handleGalleryApi } from "@/app/api/admin/gallery";
import { handleUsersApi } from "@/app/api/admin/users";
import { handleGuardiansApi } from "@/app/api/admin/guardians";
import { handleInvitationsApi } from "@/app/api/admin/invitations";
import { handleUserDeletionApi } from "@/app/api/admin/user-deletion";
import { handleGuestbookApi } from "@/app/api/admin/guestbook";
import { handleContactApi } from "@/app/api/admin/contact";
import { handlePublicationsApi } from "@/app/api/admin/publications";
import { handleEventsApi } from "@/app/api/admin/events";
import { handleCommunicationApi } from "@/app/api/admin/communication";
import { handleVideosApi } from "@/app/api/admin/videos";
import { handleR2CleanupApi } from "@/app/api/admin/r2-cleanup";
import { handleOutingSettingsApi } from "@/app/api/admin/outing-settings";
import { handleInfoSettingsApi } from "@/app/api/admin/info-settings";
import { handleInsuranceApi } from "@/app/api/admin/insurance";
import { handleAdminPresenceApi } from "@/app/api/admin/presence";
import { handleAdminAuthorizationsApi } from "@/app/api/admin/authorizations";
import { handleAdminNotificationsApi } from "@/app/api/admin/notifications";
import {
  handleMusicianProfileApi,
  handleMusicianAvatarApi,
  handleMusicianIdeasApi,
  handleMusicianInsuranceApi,
  handleMusicianBirthdaysApi,
  handleMusicianPlanningCheckApi,
  handleMusicianTrombinoscopeApi,
} from "@/app/api/musician";
import { handleMusicianPresenceApi } from "@/app/api/musician-presence";
import { handleMusicianAuthorizationsApi } from "@/app/api/musician-authorizations";
import { handleMusicianActingApi } from "@/app/api/musician-acting";
import { handleAdminAnalyticsApi } from "@/app/api/admin-analytics";
import { handleImageUpload } from "@/app/api/upload";
import { handleImageServing } from "@/app/api/images";
import { sitemapHandler } from "@/app/api/sitemap";
import { robotsHandler } from "@/app/api/robots";
import { handlePublicGalleryApi } from "@/app/api/gallery";
import { AdminLoginPage } from "@/app/admin/Login";
import {
  AdminDashboardPage,
  AdminEventsPage,
  AdminVideosPage,
  AdminPublicationsPage,
  AdminGuestbookPage,
  AdminContactPage,
  AdminUsersPage,
  AdminGalleryPage,
  AdminIdeasPage,
  AdminOutingSettingsPage,
  AdminInfoSettingsPage,
  AdminInsurancePage,
  AdminPresencePage,
  AdminFamiliesPage,
  AdminNotificationsPage,
  AdminCommunicationPage,
  AdminReservationsPage,
  AdminHelloAssoPage,
  AdminReservationsPrintPage,
  AdminReservationsCheckinPage,
} from "@/app/admin/pages";
import { MusicianLoginClient } from "@/app/musician/MusicianLogin";
import { MusicianLayout } from "@/app/musician/MusicianLayout";
import { MusicianHomeClient } from "@/app/musician/MusicianHome";
import { MusicianProfileClient } from "@/app/musician/MusicianProfile";
import { MusicianIdeeClient } from "@/app/musician/MusicianIdee";
import { MusicianAssuranceClient } from "@/app/musician/MusicianAssurance";
import { MusicianTrombinoscopeClient } from "@/app/musician/MusicianTrombinoscope";
import { MusicianDisponibilites } from "@/app/musician/MusicianDisponibilites";
import { getCachedResponse, cacheResponse, shouldCachePath } from "@/lib/cache";
import { checkRateLimit } from "@/lib/rate-limit";
import { runScheduledTick } from "@/lib/notifications/scheduled";
import { runCampaignTick } from "@/lib/communication/engine";
import { routeScheduled } from "@/lib/communication/scheduled";
import { runHelloAssoSync } from "@/lib/helloasso/sync";
import { readHelloAssoConfig } from "@/lib/helloasso/config";
import { canManageHelloAsso } from "@/lib/helloasso/access";
import { GmailTransport, getGmailAccessToken } from "@/lib/communication/gmail";
import { readGmailConfig } from "@/lib/communication/gmail-secrets";
import { communicationOperator } from "@/lib/communication/access";
import type { CommSection } from "@/lib/communication/api-types";

import { logger } from "@/lib/logger";
import { canAnswerPresenceOnline } from "@/lib/presence-beta";
import { isEffectiveProfileComplete } from "@/lib/musician-profile-gate";
export type AppContext = {};

async function adminAuthMiddleware({ request }: { request: Request }) {
  const user = await verifySession(request, "admin");
  if (!user || (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN")) {
    const url = new URL(request.url);
    return Response.redirect(new URL("/admin/login", url.origin).toString());
  }
  return { id: user.id, email: user.email, role: user.role };
}

function communicationPage(section: CommSection) {
  return async ({ request, params }: { request: Request; params: { id?: string } }) => {
    const auth = await adminAuthMiddleware({ request });
    if (auth instanceof Response) return auth;
    const isOperator = (await communicationOperator(env.DB, auth.id)) !== null;
    const id = params.id === undefined ? undefined : Number(params.id);
    if (
      id !== undefined &&
      (!/^\d+$/.test(params.id ?? "") || !Number.isSafeInteger(id) || id <= 0)
    ) {
      return new Response("Campagne introuvable.", { status: 404 });
    }
    return (
      <AdminCommunicationPage
        email={auth.email}
        role={auth.role}
        section={section}
        id={id}
        isOperator={isOperator}
      />
    );
  };
}

async function musicianAuthMiddleware({ request }: { request: Request }) {
  const identity = await resolveMusicianIdentity(request);
  const user = identity?.effective;
  if (!user) {
    const url = new URL(request.url);
    return Response.redirect(new URL("/musician/login", url.origin).toString());
  }
  const effectiveProfile = identity.profiles.find((profile) => profile.userId === user.id);
  const actorProfile = identity.profiles.find((profile) => profile.isSelf);
  const profileComplete = await isEffectiveProfileComplete(user, identity.delegated);
  return {
    profileComplete,
    email: user.email,
    userId: user.id,
    firstName: effectiveProfile?.firstName || "",
    lastName: effectiveProfile?.lastName || "",
    avatar: effectiveProfile?.avatar || null,
    actor: {
      userId: identity.actor.id,
      kind: identity.actor.kind,
      firstName: actorProfile?.firstName || "",
      lastName: actorProfile?.lastName || "",
      avatar: actorProfile?.avatar || null,
      canAnswerPresence: canAnswerPresenceOnline(identity.actor.email),
    },
    delegated: identity.delegated,
    profiles: identity.profiles,
  };
}

/**
 * Pages du portail autres que « Mon profil » : tant que le profil affiché n'est pas complet,
 * on renvoie vers le profil (le verrou est aussi visible dans la navigation).
 */
async function musicianPageAuth({ request }: { request: Request }) {
  const auth = await musicianAuthMiddleware({ request });
  if (auth instanceof Response || auth.profileComplete) return auth;
  return Response.redirect(new URL("/musician/profile", new URL(request.url).origin).toString());
}

const app = defineApp([
  route("/m/c/:token", {
    get: ({ request, params, cf }) => handleCampaignClick(env.DB, request, params.token, cf),
    head: ({ request, params, cf }) => handleCampaignClick(env.DB, request, params.token, cf),
  }),
  route("/m/o/:token", {
    get: ({ request, params, cf }) => handleCampaignOpen(env.DB, request, params.token, cf),
  }),
  route("/m/u/:token", {
    get: ({ request, params }) => handleCampaignUnsubscribe(env.DB, request, params.token),
    head: ({ request, params }) => handleCampaignUnsubscribe(env.DB, request, params.token),
    post: ({ request, params }) => handleCampaignUnsubscribe(env.DB, request, params.token),
  }),
  route("/preferences/:token", {
    get: ({ request, params }) => handleCampaignPreferences(env.DB, request, params.token),
    post: ({ request, params }) => handleCampaignPreferences(env.DB, request, params.token),
  }),
  route("/r/:slug", {
    get: ({ request, params, cf }) => handleCampaignRelay(env.DB, request, params.slug, cf),
    head: ({ request, params, cf }) => handleCampaignRelay(env.DB, request, params.slug, cf),
  }),
  setCommonHeaders(),
  ({ ctx }) => {
    ctx;
  },

  route("/api/auth/status", async ({ request }: { request: Request }) => {
    const [musicianUser, adminUser] = await Promise.all([
      verifySession(request, "musician"),
      verifySession(request, "admin"),
    ]);
    return new Response(
      JSON.stringify({
        musician: !!musicianUser,
        admin: !!adminUser,
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  }),

  route("/api/contact", {
    post: async ({ request }: { request: Request }) => {
      const rateLimitResponse = await checkRateLimit(request);
      if (rateLimitResponse) return rateLimitResponse;
      return handleContactSubmission(request);
    },
  }),

  route("/api/guestbook", {
    post: async ({ request }: { request: Request }) => {
      const rateLimitResponse = await checkRateLimit(request);
      if (rateLimitResponse) return rateLimitResponse;
      return handleGuestbookSubmission(request);
    },
  }),

  route("/api/reservations", {
    post: async ({ request }: { request: Request }) => {
      const rateLimitResponse = await checkRateLimit(request);
      if (rateLimitResponse) return rateLimitResponse;
      return handleReservationSubmission(request);
    },
  }),

  route("/api/reservations/stats", ({ request }: { request: Request }) =>
    handleReservationStatsApi(request)
  ),

  route("/api/gallery", ({ request }: { request: Request }) => handlePublicGalleryApi(request)),

  route("/api/events", async () => {
    try {
      const results = await env.DB.prepare(PUBLIC_EVENTS_API_QUERY).all<PublicEventRow>();
      const events = results.results || [];
      const now = new Date().toISOString().split("T")[0];

      return new Response(
        JSON.stringify({
          upcoming: events.filter((e) => e.date >= now),
          past: events.filter((e) => e.date < now).reverse(),
        }),
        { headers: { "Content-Type": "application/json" } }
      );
    } catch (_error) {
      return new Response(JSON.stringify({ error: "Failed to fetch events" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),

  route("/api/auth/magic-link", {
    post: async ({ request }: { request: Request }) => {
      const rateLimitResponse = await checkRateLimit(request);
      if (rateLimitResponse) return rateLimitResponse;
      return handleMagicLinkRequest(request, "admin");
    },
  }),

  route("/api/auth/musician-magic-link", {
    post: async ({ request }: { request: Request }) => {
      const rateLimitResponse = await checkRateLimit(request);
      if (rateLimitResponse) return rateLimitResponse;
      return handleMagicLinkRequest(request, "musician");
    },
  }),

  route("/api/admin/events", ({ request }: { request: Request }) => handleEventsApi(request)),
  route("/api/admin/communication/*", ({ request }) => handleCommunicationApi(request)),
  route("/api/admin/videos", ({ request }: { request: Request }) => handleVideosApi(request)),
  route("/api/admin/publications", ({ request }: { request: Request }) =>
    handlePublicationsApi(request)
  ),
  route("/api/admin/guestbook", ({ request }: { request: Request }) => handleGuestbookApi(request)),
  route("/api/admin/contact", ({ request }: { request: Request }) => handleContactApi(request)),
  route("/api/admin/users", ({ request }: { request: Request }) => handleUsersApi(request)),
  route("/api/admin/guardians", ({ request }: { request: Request }) => handleGuardiansApi(request)),
  route("/api/admin/invitations", ({ request }: { request: Request }) =>
    handleInvitationsApi(request)
  ),
  route("/api/admin/user-deletion", ({ request }: { request: Request }) =>
    handleUserDeletionApi(request)
  ),
  route("/api/admin/reservations", ({ request }: { request: Request }) =>
    handleReservationsAdminApi(request)
  ),
  route("/api/admin/reservations/checkins", ({ request }: { request: Request }) =>
    handleReservationCheckinsApi(request)
  ),
  route("/api/admin/reservations/events", ({ request }: { request: Request }) =>
    handleReservationEventsApi(request)
  ),
  route("/api/admin/helloasso", ({ request }: { request: Request }) =>
    handleHelloAssoAdminApi(request)
  ),
  route("/api/admin/gallery", ({ request }: { request: Request }) => handleGalleryApi(request)),
  route("/api/admin/upload", async ({ request }: { request: Request }) => {
    const rateLimitResponse = await checkRateLimit(request);
    if (rateLimitResponse) return rateLimitResponse;
    return handleImageUpload(request);
  }),
  route("/api/admin/r2-cleanup", ({ request }: { request: Request }) =>
    handleR2CleanupApi(request)
  ),
  route("/api/admin/ideas", ({ request }: { request: Request }) => handleIdeasApi(request)),
  route("/api/admin/outing-settings", ({ request }: { request: Request }) =>
    handleOutingSettingsApi(request)
  ),
  route("/api/admin/info-settings", ({ request }: { request: Request }) =>
    handleInfoSettingsApi(request)
  ),
  route("/api/admin/insurance", ({ request }: { request: Request }) => handleInsuranceApi(request)),

  route("/api/admin/presence", ({ request }: { request: Request }) =>
    handleAdminPresenceApi(request)
  ),
  route("/api/admin/authorizations", ({ request }: { request: Request }) =>
    handleAdminAuthorizationsApi(request)
  ),
  route("/api/admin/notifications", ({ request }: { request: Request }) =>
    handleAdminNotificationsApi(request)
  ),

  route("/api/admin/analytics", ({ request }: { request: Request }) =>
    handleAdminAnalyticsApi(request)
  ),

  route("/api/musician/profile", ({ request }: { request: Request }) =>
    handleMusicianProfileApi(request)
  ),
  route("/api/musician/acting", ({ request }: { request: Request }) =>
    handleMusicianActingApi(request)
  ),
  route("/api/musician/avatar", ({ request }: { request: Request }) =>
    handleMusicianAvatarApi(request)
  ),
  route("/api/musician/ideas", ({ request }: { request: Request }) =>
    handleMusicianIdeasApi(request)
  ),
  route("/api/musician/insurance", ({ request }: { request: Request }) =>
    handleMusicianInsuranceApi(request)
  ),
  route("/api/musician/birthdays", ({ request }: { request: Request }) =>
    handleMusicianBirthdaysApi(request)
  ),
  route("/api/musician/planning-check", ({ request }: { request: Request }) =>
    handleMusicianPlanningCheckApi(request)
  ),
  route("/api/musician/trombinoscope", ({ request }: { request: Request }) =>
    handleMusicianTrombinoscopeApi(request)
  ),
  route("/api/musician/presence", ({ request }: { request: Request }) =>
    handleMusicianPresenceApi(request)
  ),
  route("/api/musician/authorizations", ({ request }: { request: Request }) =>
    handleMusicianAuthorizationsApi(request)
  ),

  // Public API for info settings (read-only, returns only active settings)
  route("/api/info-settings", async ({ request }: { request: Request }) => {
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }
    try {
      const settings = await env.DB.prepare(
        "SELECT * FROM info_settings WHERE is_active = 1 LIMIT 1"
      ).first<InfoSettings>();
      if (!settings) {
        return new Response(JSON.stringify({ is_active: 0 }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(settings), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      logger.error("Error fetching info settings:", error);
      return new Response(JSON.stringify({ error: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),

  route("/api/videos", async ({ request }: { request: Request }) => {
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }
    try {
      const results = await env.DB.prepare(
        "SELECT * FROM videos ORDER BY sort_order ASC"
      ).all<Video>();
      return new Response(JSON.stringify(results.results || []), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      logger.error("Error fetching videos:", error);
      return new Response(JSON.stringify({ error: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),

  route("/api/outing-settings", async ({ request }: { request: Request }) => {
    if (request.method !== "GET") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }
    try {
      const settings = await env.DB.prepare(
        "SELECT * FROM outing_settings WHERE id = 1"
      ).first<OutingSettings>();
      if (!settings) {
        return new Response(JSON.stringify({ is_active: 0 }), {
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(settings), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      logger.error("Error fetching outing settings:", error);
      return new Response(JSON.stringify({ error: "Internal server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),

  route("/images/r2/*", ({ request }: { request: Request }) => handleImageServing(request)),

  route("/the-dansant", ({ request }: { request: Request }) => {
    const url = new URL(request.url);
    url.pathname = "/sucy-dansant-2027";
    return Response.redirect(url.toString(), 302);
  }),
  route("/sitemap.xml", () => sitemapHandler()),
  route("/robots.txt", () => robotsHandler()),

  route("/admin/verify", {
    get: ({ request, rw }: { request: Request; rw: { nonce: string } }) =>
      handleMagicLinkVerifyGet(request, "admin", rw.nonce),
    post: ({ request }: { request: Request }) => handleMagicLinkVerify(request, "admin"),
  }),
  route("/admin/logout", ({ request }: { request: Request }) => handleLogout(request, "admin")),

  route("/musician/verify", {
    get: ({ request, rw }: { request: Request; rw: { nonce: string } }) =>
      handleMagicLinkVerifyGet(request, "musician", rw.nonce),
    post: ({ request }: { request: Request }) => handleMagicLinkVerify(request, "musician"),
  }),
  route("/musician/logout", ({ request }: { request: Request }) =>
    handleLogout(request, "musician")
  ),

  render(Document, [
    layout(Layout, [
      route("/", Home),
      // URL imprimée en QR code sur l'affiche : ne jamais la changer.
      route("/rencontre-harmonies-2026", RencontreHarmonies2026),
      route("/sucy-dansant-2027", SucyDansant2027),
      route("/the-dansant-2026", TheDansant),
      route("/billetterie", Billetterie),
      route("/about", About),
      route("/harmonie", Harmonie),
      route("/partenaires", Partenaires),
      route("/contact", Contact),
      route("/videos", Videos),
      route("/publications", Publications),
      route("/livre-or", LivreOr),
      route("/adhesion", Adhesion),
      route("/legal", Legal),
    ]),

    route("/admin/login", () => <AdminLoginPage />),

    route("/admin", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminDashboardPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/events", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminEventsPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/communication", communicationPage("overview")),
    route("/admin/communication/campagnes", communicationPage("campagnes")),
    route("/admin/communication/campagnes/:id", communicationPage("campagne")),
    route("/admin/communication/calendrier", communicationPage("calendrier")),
    route("/admin/communication/contacts", communicationPage("contacts")),
    route("/admin/communication/structures", communicationPage("structures")),
    route("/admin/communication/modeles", communicationPage("modeles")),
    route("/admin/communication/statistiques", communicationPage("statistiques")),
    route("/admin/communication/reglages", communicationPage("reglages")),

    route("/admin/videos", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminVideosPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/publications", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminPublicationsPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/guestbook", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminGuestbookPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/contact", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminContactPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/users", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminUsersPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/gallery", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminGalleryPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/ideas", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminIdeasPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/outing-settings", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminOutingSettingsPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/info-settings", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminInfoSettingsPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/insurance", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminInsurancePage email={auth.email} role={auth.role} />;
    }),

    route("/admin/presence", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminPresencePage email={auth.email} role={auth.role} />;
    }),

    route("/admin/familles", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminFamiliesPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/emails", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminNotificationsPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/reservations", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminReservationsPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/helloasso", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return (
        <AdminHelloAssoPage
          email={auth.email}
          role={auth.role}
          allowed={canManageHelloAsso(auth.role)}
        />
      );
    }),

    route("/admin/reservations/impression", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminReservationsPrintPage email={auth.email} role={auth.role} />;
    }),

    route("/admin/reservations/accueil", async ({ request }: { request: Request }) => {
      const auth = await adminAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      return <AdminReservationsCheckinPage email={auth.email} role={auth.role} />;
    }),

    route("/musician/login", () => <MusicianLoginClient />),

    route("/musician/portal", async ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      const user = await verifySession(request, "musician");
      if (user) {
        return Response.redirect(new URL("/musician/", url.origin).toString());
      }
      return Response.redirect(new URL("/musician/login", url.origin).toString());
    }),

    route("/musician/", async ({ request }: { request: Request }) => {
      const auth = await musicianPageAuth({ request });
      if (auth instanceof Response) return auth;
      const pathname = new URL(request.url).pathname;
      return (
        <MusicianLayout
          pathname={pathname}
          firstName={auth.firstName}
          lastName={auth.lastName}
          avatar={auth.avatar}
          userId={auth.userId}
          actor={auth.actor}
          delegated={auth.delegated}
          profiles={auth.profiles}
          profileComplete={auth.profileComplete}
        >
          <MusicianHomeClient
            userId={auth.userId}
            firstName={auth.firstName}
            lastName={auth.lastName}
          />
        </MusicianLayout>
      );
    }),

    route("/musician/profile", async ({ request }: { request: Request }) => {
      const auth = await musicianAuthMiddleware({ request });
      if (auth instanceof Response) return auth;
      const pathname = new URL(request.url).pathname;
      return (
        <MusicianLayout
          pathname={pathname}
          firstName={auth.firstName}
          lastName={auth.lastName}
          avatar={auth.avatar}
          userId={auth.userId}
          actor={auth.actor}
          delegated={auth.delegated}
          profiles={auth.profiles}
          profileComplete={auth.profileComplete}
        >
          <MusicianProfileClient userId={auth.userId} />
        </MusicianLayout>
      );
    }),

    route("/musician/idee", async ({ request }: { request: Request }) => {
      const auth = await musicianPageAuth({ request });
      if (auth instanceof Response) return auth;
      const pathname = new URL(request.url).pathname;
      return (
        <MusicianLayout
          pathname={pathname}
          firstName={auth.firstName}
          lastName={auth.lastName}
          avatar={auth.avatar}
          userId={auth.userId}
          actor={auth.actor}
          delegated={auth.delegated}
          profiles={auth.profiles}
          profileComplete={auth.profileComplete}
        >
          <MusicianIdeeClient />
        </MusicianLayout>
      );
    }),

    route("/musician/assurance", async ({ request }: { request: Request }) => {
      const auth = await musicianPageAuth({ request });
      if (auth instanceof Response) return auth;
      const pathname = new URL(request.url).pathname;
      return (
        <MusicianLayout
          pathname={pathname}
          firstName={auth.firstName}
          lastName={auth.lastName}
          avatar={auth.avatar}
          userId={auth.userId}
          actor={auth.actor}
          delegated={auth.delegated}
          profiles={auth.profiles}
          profileComplete={auth.profileComplete}
        >
          <MusicianAssuranceClient />
        </MusicianLayout>
      );
    }),

    route("/musician/trombinoscope", async ({ request }: { request: Request }) => {
      const auth = await musicianPageAuth({ request });
      if (auth instanceof Response) return auth;
      const pathname = new URL(request.url).pathname;
      return (
        <MusicianLayout
          pathname={pathname}
          firstName={auth.firstName}
          lastName={auth.lastName}
          avatar={auth.avatar}
          userId={auth.userId}
          actor={auth.actor}
          delegated={auth.delegated}
          profiles={auth.profiles}
          profileComplete={auth.profileComplete}
        >
          <MusicianTrombinoscopeClient />
        </MusicianLayout>
      );
    }),

    route("/musician/disponibilites", async ({ request }: { request: Request }) => {
      const auth = await musicianPageAuth({ request });
      if (auth instanceof Response) return auth;
      const pathname = new URL(request.url).pathname;
      return (
        <MusicianLayout
          pathname={pathname}
          firstName={auth.firstName}
          lastName={auth.lastName}
          avatar={auth.avatar}
          userId={auth.userId}
          actor={auth.actor}
          delegated={auth.delegated}
          profiles={auth.profiles}
          profileComplete={auth.profileComplete}
        >
          <MusicianDisponibilites />
        </MusicianLayout>
      );
    }),
  ]),
]);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (shouldCachePath(url.pathname) && request.method === "GET") {
      const cached = await getCachedResponse(request);
      if (cached) {
        return cached;
      }
    }

    const response = await app.fetch(request, env, ctx);

    if (shouldCachePath(url.pathname) && request.method === "GET") {
      return cacheResponse(request, response);
    }

    return response;
  },
  async scheduled(
    controller: { scheduledTime: number; cron: string; noRetry(): void },
    environment: Env,
    _ctx: ExecutionContext
  ): Promise<void> {
    await routeScheduled(
      controller.cron,
      () => runScheduledTick(environment.DB),
      () => {
        const config = readGmailConfig(environment);
        return runCampaignTick(environment.DB, {
          gmailConfigured: Boolean(config),
          transport: new GmailTransport(),
          getAccessToken: (connectedAt) => getGmailAccessToken(environment.DB, config, connectedAt),
        });
      },
      () => runHelloAssoSync(environment.DB, readHelloAssoConfig(environment))
    );
  },
};
