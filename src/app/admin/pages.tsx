import { AdminLayout } from "./AdminLayout";
import { AdminDashboard } from "./Dashboard";
import { EventsAdminClient } from "./EventsAdmin";
import { VideosAdminClient } from "./VideosAdmin";
import { PublicationsAdminClient } from "./PublicationsAdmin";
import { GuestbookAdminClient } from "./GuestbookAdmin";
import { ContactAdminClient } from "./ContactAdmin";
import { UsersAdminClient } from "./UsersAdmin";
import { GalleryAdminClient } from "./GalleryAdmin";
import { IdeasAdminClient } from "./IdeasAdmin";
import { OutingSettingsClient } from "./OutingSettingsAdmin";
import { InfoSettingsClient } from "./InfoSettingsAdmin";
import { NotificationsAdminClient } from "./NotificationsAdmin";
import { InsuranceAdminClient } from "./InsuranceAdmin";
import { PresenceAdminClient } from "./PresenceAdmin";
import { FamiliesAdminClient } from "./FamiliesAdmin";
import { ReservationsPrintClient } from "./ReservationsAdmin";
import { ReservationsHubClient } from "./ReservationsHub";
import { HelloAssoAdminClient } from "./HelloAssoAdmin";
import { ReservationsCheckinClient } from "./ReservationsCheckin";

import { CommunicationShell } from "./communication/CommunicationShell";
import { Card, CardContent } from "@/app/components/ui/card";

import type { UserRole } from "@/db/types";
import type { CommSection } from "@/lib/communication/api-types";

interface AdminPageProps {
  email: string;
  role: UserRole;
}

export function AdminDashboardPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <AdminDashboard />
    </AdminLayout>
  );
}

export function AdminEventsPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <EventsAdminClient />
    </AdminLayout>
  );
}

export function AdminVideosPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <VideosAdminClient />
    </AdminLayout>
  );
}

export function AdminPublicationsPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <PublicationsAdminClient />
    </AdminLayout>
  );
}

export function AdminGuestbookPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <GuestbookAdminClient />
    </AdminLayout>
  );
}

export function AdminContactPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <ContactAdminClient />
    </AdminLayout>
  );
}

export function AdminUsersPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <UsersAdminClient currentUserRole={role} currentUserEmail={email} />
    </AdminLayout>
  );
}

export function AdminGalleryPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <GalleryAdminClient />
    </AdminLayout>
  );
}

export function AdminIdeasPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <IdeasAdminClient />
    </AdminLayout>
  );
}

export function AdminOutingSettingsPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <OutingSettingsClient />
    </AdminLayout>
  );
}

export function AdminInfoSettingsPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <InfoSettingsClient />
    </AdminLayout>
  );
}

export function AdminInsurancePage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <InsuranceAdminClient />
    </AdminLayout>
  );
}

export function AdminPresencePage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <PresenceAdminClient />
    </AdminLayout>
  );
}

export function AdminFamiliesPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <FamiliesAdminClient />
    </AdminLayout>
  );
}

export function AdminNotificationsPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <NotificationsAdminClient />
    </AdminLayout>
  );
}

export function AdminReservationsPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <ReservationsHubClient />
    </AdminLayout>
  );
}

/** HelloAsso : synchronisation et comptabilité. Accès décidé par `canManageHelloAsso`. */
export function AdminHelloAssoPage({
  email,
  role,
  allowed,
}: AdminPageProps & { allowed: boolean }) {
  return (
    <AdminLayout email={email} role={role}>
      {allowed ? (
        <HelloAssoAdminClient />
      ) : (
        <Card className="mx-auto max-w-xl">
          <CardContent className="p-6 text-sm text-muted-foreground">
            Accès réservé : cette page est ouverte aux super-administrateurs.
          </CardContent>
        </Card>
      )}
    </AdminLayout>
  );
}

export function AdminReservationsPrintPage({ email, role }: AdminPageProps) {
  return (
    <AdminLayout email={email} role={role}>
      <ReservationsPrintClient />
    </AdminLayout>
  );
}

/** Pointage à l'entrée : plein écran pour téléphone, sans le menu de l'admin. */
export function AdminReservationsCheckinPage({ email }: AdminPageProps) {
  return <ReservationsCheckinClient email={email} />;
}

/**
 * Module Communication. Le lien du menu est réservé aux SUPER_ADMIN, mais seul un opérateur
 * (table `comm_operators`) voit les pages : sinon carte « Accès réservé », sans aucun appel API.
 */
export function AdminCommunicationPage({
  email,
  role,
  section,
  id,
  isOperator,
}: AdminPageProps & { section: CommSection; id?: number; isOperator: boolean }) {
  return (
    <AdminLayout email={email} role={role}>
      {isOperator ? (
        <CommunicationShell section={section} id={id} />
      ) : (
        <Card className="mx-auto mt-8 max-w-lg">
          <CardContent className="space-y-2 p-6 text-center">
            <h1 className="text-xl font-bold text-foreground">Accès réservé</h1>
            <p className="text-sm text-muted-foreground">
              Le module Communication est réservé aux personnes autorisées à envoyer des messages au
              nom de l&apos;association. Demandez l&apos;accès au président si nécessaire.
            </p>
            <a href="/admin" className="inline-block text-sm text-primary underline">
              Retour au tableau de bord
            </a>
          </CardContent>
        </Card>
      )}
    </AdminLayout>
  );
}
