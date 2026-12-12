import {
  accountDeletionPreview,
  deactivateOwnAccount,
  loginAccount,
  logoutSession,
  reactivateOwnAccount,
  registerAccount,
  requireMutationSession,
  requirePlatformAdminMutation,
  requirePlatformAdminSession,
  deleteOwnAccount,
  requireSession,
  sessionFromRequest,
  updateAccount,
} from "@/lib/auth";
import { cancelOAuth, completeOAuth, finishOAuth, oauthPendingInfo, parseProvider, startOAuth } from "@/lib/oauth";
import {
  adminInsights,
  adminSummary,
  adminSystem,
  adminUsers,
  cancelResetLink,
  checkResetLink,
  createResetLink,
  revokeUserSessions,
  setUserDisabled,
  setUserPlatformAdmin,
  redeemResetLink,
} from "@/lib/admin";
import {
  challengeArchive,
  emptyBin,
  groupTrash,
  personalTrash,
  previewTrashAction,
  purgeTrashItem,
  restoreTrashItem,
} from "@/lib/goa/trash";
import { adminFeedback, FEEDBACK_MAX_BYTES, submitFeedback } from "@/lib/feedback";
import {
  addGroupCatalogItem,
  addGroupCatalogItemsInBulk,
  addPersonalCatalogItem,
  addPersonalCatalogItemsInBulk,
  archiveCatalogItem,
  archiveManyGroupCatalogItems,
  archiveManyPersonalCatalogItems,
  archivePersonalCatalogItem,
  catalogItemDetail,
  createGroupLibrary,
  groupCatalogShelf,
  personalCatalogShelf,
  createPersonalLibrary,
  deleteCatalogLibrary,
  listGroupCatalog,
  listGroupLibraries,
  listCatalogLibraryProperties,
  listPersonalCatalog,
  listPersonalLibraries,
  personalCatalogItemDetail,
  updateCatalogLibrary,
  updateCatalogLibraryProperty,
  searchGroupCatalogItems,
  searchPersonalCatalogItems,
  updateCatalogItem,
  updatePersonalCatalogItem,
} from "@/lib/goa/catalog";
import {
  archiveGroupCatalogAttribute,
  archivePersonalCatalogAttribute,
  createGroupCatalogAttribute,
  createPersonalCatalogAttribute,
  listGroupCatalogAttributes,
  listPersonalCatalogAttributes,
} from "@/lib/goa/catalog-attributes";
import type { CatalogKind } from "@/lib/goa/catalog";
import { groupTaste } from "@/lib/goa/taste";

function catalogKindParam(request: Request): CatalogKind | undefined {
  const raw = new URL(request.url).searchParams.get("kind");
  return raw === "film" || raw === "book" || raw === "other" ? raw : undefined;
}

/** `?libraryId=` picks any workspace library; `?kind=` keeps working for film/book/other. */
function catalogAttributeFilter(request: Request) {
  return { kind: catalogKindParam(request), libraryId: new URL(request.url).searchParams.get("libraryId") };
}
import {
  addMetric,
  addChallengeLibrary,
  addSharedResponseType,
  archiveChallengeItem,
  archiveEntryType,
  removeChallengeLibrary,
  archiveMetric,
  assignCheckpointItems,
  challengePreflight,
  curateResults,
  deleteEntry,
  duplicateChallenge,
  duplicateTemplate,
  getChallengeDetail,
  getTemplatePreview,
  listEntries,
  listTemplates,
  previewListImport,
  publicResults,
  publishResults,
  reorderResultBlocks,
  saveCheckpoints,
  setExpectationEnabled,
  setPageCountEnabled,
  setParticipantNameConsent,
  saveEntry,
  saveChallengeFields,
  updateMetric,
  saveChallengeItems,
  setChallengeParticipants,
  setChallengeTemplate,
  setTemplateFeatured,
  softDeleteChallenge,
  transitionChallenge,
  unpublishChallengeResults,
  unpublishChallengeTemplate,
  updateChallenge,
  updateChallengeItem,
  updateEntry,
  updateEntryTypeVisibility,
  revealItem,
} from "@/lib/goa-challenges";
import {
  acceptInvite,
  bootstrap,
  cancelMemberRequest,
  createChallenge,
  createGroup,
  createInvite,
  createPersonalChallenge,
  leaveGroup,
  removeGroupMember,
  previewInvite,
  requestGroupMember,
  respondToMemberRequest,
  setGroupMemberRole,
  softDeleteGroup,
  updateGroup,
} from "@/lib/goa-domain";
import { getPool } from "@/lib/db";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import {
  ApiError,
  handleApi,
  json,
  notFound,
  readJsonObject,
  requireMutationOrigin,
} from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function segments(request: Request): string[] {
  return new URL(request.url).pathname.split("/").filter(Boolean).slice(1);
}

function isPath(path: string[], ...expected: string[]): boolean {
  return path.length === expected.length && path.every((part, index) => part === expected[index]);
}

export async function GET(request: Request): Promise<Response> {
  return handleApi(async () => {
    const path = segments(request);
    if (isPath(path, "health")) {
      const database = await getPool().query<{ now: Date }>("SELECT now() AS now");
      return json({ ok: true, database: database.rows[0]?.now?.toISOString() ?? null });
    }
    if (isPath(path, "bootstrap")) return json(await bootstrap(await sessionFromRequest(request)));
    if (isPath(path, "auth", "oauth", "pending")) return json(await oauthPendingInfo(request));
    if (path[0] === "auth" && path[1] === "oauth" && (path.length === 3 || (path.length === 4 && path[3] === "callback"))) {
      const provider = parseProvider(path[2]);
      if (!provider) notFound();
      await rateLimit("login", clientIp(request));
      return path.length === 3 ? startOAuth(request, provider) : finishOAuth(request, provider);
    }
    if (path[0] === "admin") {
      await requirePlatformAdminSession(request);
      if (isPath(path, "admin", "summary")) return json(await adminSummary(new URL(request.url).searchParams));
      if (isPath(path, "admin", "insights")) return json(await adminInsights(new URL(request.url).searchParams));
      if (isPath(path, "admin", "users")) return json(await adminUsers(new URL(request.url).searchParams));
      if (isPath(path, "admin", "feedback")) return json(await adminFeedback(new URL(request.url).searchParams));
      if (isPath(path, "admin", "system")) return json(await adminSystem());
      return notFound();
    }
    // The doors anyone can knock on without an account: counted per address.
    if ((path[0] === "invites" || path[0] === "templates" || path[0] === "results") && path.length <= 2) {
      await rateLimit("publicRead", clientIp(request));
    }
    if (path[0] === "invites" && path.length === 2) {
      return json(await previewInvite(path[1], await sessionFromRequest(request)));
    }
    if (isPath(path, "templates")) return json(await listTemplates());
    if (path[0] === "templates" && path.length === 2) return json(await getTemplatePreview(path[1]));
    if (path[0] === "results" && path.length === 2) return json(await publicResults(path[1]));
    if (path[0] === "groups" && path[2] === "catalog" && path.length === 3) {
      return json(await listGroupCatalog(await requireSession(request), path[1]));
    }
    // Ahead of the item-detail route below on purpose — both match length 4,
    // and "search" is never a real item id.
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "search" && path.length === 4) {
      const params = new URL(request.url).searchParams;
      return json(await searchGroupCatalogItems(
        await requireSession(request), path[1],
        { kind: params.get("kind"), libraryId: params.get("libraryId") }, params.get("title"),
      ));
    }
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "shelf" && path.length === 4) {
      return json(await groupCatalogShelf(await requireSession(request), path[1]));
    }
    if (path[0] === "groups" && path[2] === "taste" && path.length === 3) {
      return json(await groupTaste(await requireSession(request), path[1]));
    }
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "libraries" && path.length === 4) {
      return json(await listGroupLibraries(await requireSession(request), path[1]));
    }
    if (path[0] === "groups" && path[2] === "catalog" && path.length === 4) {
      return json(await catalogItemDetail(await requireSession(request), path[1], path[3]));
    }
    if (isPath(path, "personal", "catalog")) {
      return json(await listPersonalCatalog(await requireSession(request)));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "search" && path.length === 3) {
      const params = new URL(request.url).searchParams;
      return json(await searchPersonalCatalogItems(
        await requireSession(request),
        { kind: params.get("kind"), libraryId: params.get("libraryId") }, params.get("title"),
      ));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "shelf" && path.length === 3) {
      return json(await personalCatalogShelf(await requireSession(request)));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "libraries" && path.length === 3) {
      return json(await listPersonalLibraries(await requireSession(request)));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path.length === 3) {
      return json(await personalCatalogItemDetail(await requireSession(request), path[2]));
    }
    if (path[0] === "catalog" && path[1] === "libraries" && path[3] === "properties" && path.length === 4) {
      return json(await listCatalogLibraryProperties(await requireSession(request), path[2]));
    }
    if (path[0] === "groups" && path[2] === "catalog-attributes" && path.length === 3) {
      return json(await listGroupCatalogAttributes(await requireSession(request), path[1], catalogAttributeFilter(request)));
    }
    if (isPath(path, "personal", "catalog-attributes")) {
      return json(await listPersonalCatalogAttributes(await requireSession(request), catalogAttributeFilter(request)));
    }
    if (path[0] === "challenges" && path.length === 2) {
      return json(await getChallengeDetail(await requireSession(request), path[1]));
    }
    if (path[0] === "challenges" && path[2] === "preflight" && path.length === 3) {
      return json(await challengePreflight(await requireSession(request), path[1]));
    }
    if (path[0] === "challenges" && path[2] === "entries" && path.length === 3) {
      return json({ entries: await listEntries(await requireSession(request), path[1]) });
    }
    if (isPath(path, "personal", "trash")) {
      return json(await personalTrash(await requireSession(request)));
    }
    if (path[0] === "groups" && path[2] === "trash" && path.length === 3) {
      return json(await groupTrash(await requireSession(request), path[1]));
    }
    if (path[0] === "challenges" && path[2] === "archive" && path.length === 3) {
      return json(await challengeArchive(await requireSession(request), path[1]));
    }
    if (isPath(path, "account", "deletion-preview")) {
      return json(await accountDeletionPreview(await requireSession(request)));
    }
    return notFound();
  }, request);
}

export async function POST(request: Request): Promise<Response> {
  return handleApi(async () => {
    const path = segments(request);
    if (isPath(path, "auth", "register")) {
      requireMutationOrigin(request);
      await rateLimit("register", clientIp(request));
      const result = await registerAccount(await readJsonObject(request));
      return json({ user: result.user, csrfToken: result.csrfToken }, 201, { "set-cookie": result.setCookie });
    }
    if (isPath(path, "auth", "login")) {
      requireMutationOrigin(request);
      await rateLimit("login", clientIp(request));
      const result = await loginAccount(await readJsonObject(request), clientIp(request));
      return json({ user: result.user, csrfToken: result.csrfToken }, 200, { "set-cookie": result.setCookie });
    }
    // Apple answers with a cross-site form POST: no Origin check here, the state in the flow cookie stands in.
    if (path[0] === "auth" && path[1] === "oauth" && path[3] === "callback" && path.length === 4) {
      const provider = parseProvider(path[2]);
      if (!provider) notFound();
      await rateLimit("login", clientIp(request));
      return finishOAuth(request, provider);
    }
    if (isPath(path, "auth", "oauth", "complete")) {
      requireMutationOrigin(request);
      await rateLimit("login", clientIp(request));
      const result = await completeOAuth(request, await readJsonObject(request), clientIp(request));
      return json({ user: result.user, csrfToken: result.csrfToken }, 200, result.cookies.map((cookie): [string, string] => ["set-cookie", cookie]));
    }
    if (isPath(path, "auth", "oauth", "cancel")) {
      requireMutationOrigin(request);
      return json({ ok: true }, 200, { "set-cookie": await cancelOAuth(request) });
    }
    if (isPath(path, "auth", "logout")) {
      const session = await requireMutationSession(request, { allowDeactivated: true });
      return json({ ok: true }, 200, { "set-cookie": await logoutSession(session) });
    }
    // A new-password link an admin handed over (there is no e-mail channel, so no "forgot password" route).
    if (isPath(path, "auth", "forgot")) notFound();
    if (isPath(path, "auth", "reset", "check")) {
      requireMutationOrigin(request);
      await rateLimit("login", clientIp(request));
      return json(await checkResetLink(await readJsonObject(request)));
    }
    if (isPath(path, "auth", "reset")) {
      requireMutationOrigin(request);
      await rateLimit("login", clientIp(request));
      return json(await redeemResetLink(await readJsonObject(request)));
    }

    if (isPath(path, "feedback")) {
      requireMutationOrigin(request);
      await rateLimit("feedback", clientIp(request));
      const feedbackSession = await sessionFromRequest(request);
      if (feedbackSession) {
        await rateLimit("feedbackAccount", feedbackSession.user.id);
        await rateLimit("feedbackAccountDaily", feedbackSession.user.id);
      } else {
        await rateLimit("feedbackAnonymousDaily", "signed-out");
      }
      const result = await submitFeedback(
        feedbackSession,
        await readJsonObject(request, FEEDBACK_MAX_BYTES),
        { appVersion: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ?? null },
      );
      return json(result, 201);
    }

    if (path[0] === "admin") {
      const adminSession = await requirePlatformAdminMutation(request);
      const adminBody = await readJsonObject(request);
      if (isPath(path, "admin", "users", "disable")) return json(await setUserDisabled(adminSession, adminBody));
      if (isPath(path, "admin", "users", "set-admin")) return json(await setUserPlatformAdmin(adminSession, adminBody));
      if (isPath(path, "admin", "users", "revoke-sessions")) {
        return json(await revokeUserSessions(adminSession, adminBody));
      }
      if (isPath(path, "admin", "users", "reset-link")) return json(await createResetLink(adminSession, adminBody));
      if (isPath(path, "admin", "users", "reset-link", "cancel")) return json(await cancelResetLink(adminSession, adminBody));
      return notFound();
    }

    const session = await requireMutationSession(request, { allowDeactivated: true });
    const assignsItems = path[0] === "challenges" && path[2] === "items" && path[3] === "assign" && path.length === 4;
    // A full library's order can carry two IDs for each item, plus its position.
    const body = await readJsonObject(request, assignsItems ? 256 * 1024 : undefined);

    // Account lifecycle. A deactivated account may only reactivate or log out.
    if (isPath(path, "account", "reactivate")) {
      return json(await reactivateOwnAccount(session));
    }
    if (session.user.deactivated) {
      throw new ApiError(403, "account_deactivated", "Sua conta está desativada. Reative-a para continuar.");
    }
    if (isPath(path, "account", "deactivate")) {
      const result = await deactivateOwnAccount(session);
      return json({ ok: true }, 200, { "set-cookie": result.setCookie });
    }
    if (isPath(path, "account", "delete")) {
      const result = await deleteOwnAccount(session, body);
      return json({ ok: true }, 200, { "set-cookie": result.setCookie });
    }

    // Recoverable-deletion bin (docs/architecture.md › Lixeira e recuperação). Scope lives in the URL; the
    // service re-derives the caller's role from the object's group.
    if ((isPath(path, "personal", "trash", "preview")) ||
        (path[0] === "groups" && path[2] === "trash" && path[3] === "preview" && path.length === 4) ||
        (path[0] === "challenges" && path[2] === "trash" && path[3] === "preview" && path.length === 4)) {
      return json(await previewTrashAction(session, body));
    }
    if ((isPath(path, "personal", "trash", "restore")) ||
        (path[0] === "groups" && path[2] === "trash" && path[3] === "restore" && path.length === 4) ||
        (path[0] === "challenges" && path[2] === "trash" && path[3] === "restore" && path.length === 4)) {
      return json(await restoreTrashItem(session, body));
    }
    if ((isPath(path, "personal", "trash", "purge")) ||
        (path[0] === "groups" && path[2] === "trash" && path[3] === "purge" && path.length === 4) ||
        (path[0] === "challenges" && path[2] === "trash" && path[3] === "purge" && path.length === 4)) {
      return json(await purgeTrashItem(session, body));
    }
    if (isPath(path, "personal", "trash", "empty")) {
      return json(await emptyBin(session, "personal", body.force === true));
    }
    if (path[0] === "groups" && path[2] === "trash" && path[3] === "empty" && path.length === 4) {
      return json(await emptyBin(session, { groupId: path[1] }, body.force === true));
    }

    if (isPath(path, "groups")) return json(await createGroup(session, body), 201);
    if (path[0] === "groups" && path[2] === "members" && path.length === 3) {
      return json(await requestGroupMember(session, path[1], body));
    }
    if (path[0] === "groups" && path[2] === "members" && path.length === 5 && path[4] === "remove") {
      return json(await removeGroupMember(session, path[1], path[3]));
    }
    if (path[0] === "groups" && path[2] === "catalog-attributes" && path.length === 3) {
      return json(await createGroupCatalogAttribute(session, path[1], body), 201);
    }
    if (isPath(path, "personal", "catalog-attributes")) {
      return json(await createPersonalCatalogAttribute(session, body), 201);
    }
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "items" && path[4] === "bulk" && path.length === 5) {
      return json(await addGroupCatalogItemsInBulk(session, path[1], body), 201);
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "items" && path[3] === "bulk" && path.length === 4) {
      return json(await addPersonalCatalogItemsInBulk(session, body), 201);
    }
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "items" && path.length === 4) {
      return json(await addGroupCatalogItem(session, path[1], body), 201);
    }
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "remove" && path.length === 4) {
      return json(await archiveManyGroupCatalogItems(session, path[1], body));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "remove" && path.length === 3) {
      return json(await archiveManyPersonalCatalogItems(session, body));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "items" && path.length === 3) {
      return json(await addPersonalCatalogItem(session, body), 201);
    }
    if (path[0] === "groups" && path[2] === "catalog" && path[3] === "libraries" && path.length === 4) {
      return json(await createGroupLibrary(session, path[1], body), 201);
    }
    if (path[0] === "personal" && path[1] === "catalog" && path[2] === "libraries" && path.length === 3) {
      return json(await createPersonalLibrary(session, body), 201);
    }
    if (path[0] === "groups" && path[2] === "leave" && path.length === 3) {
      return json(await leaveGroup(session, path[1]));
    }
    if (path[0] === "member-requests" && path.length === 3 && path[2] === "accept") {
      return json(await respondToMemberRequest(session, path[1], "accept"));
    }
    if (path[0] === "member-requests" && path.length === 3 && path[2] === "decline") {
      return json(await respondToMemberRequest(session, path[1], "decline"));
    }
    if (path[0] === "member-requests" && path.length === 3 && path[2] === "cancel") {
      return json(await cancelMemberRequest(session, path[1]));
    }
    if (path[0] === "groups" && path[2] === "invites" && path.length === 3) {
      const result = await createInvite(session, path[1], body);
      const origin = new URL(request.url).origin;
      return json({ ...result, url: `${origin}/invites/${encodeURIComponent(result.token)}` }, 201);
    }
    if (path[0] === "invites" && path.length === 2) return json(await acceptInvite(session, path[1]));
    if (path[0] === "groups" && path[2] === "challenges" && path.length === 3) {
      return json(await createChallenge(session, path[1], body), 201);
    }
    if (isPath(path, "personal", "challenges")) {
      return json(await createPersonalChallenge(session, body), 201);
    }
    if (path[0] === "challenges" && path[2] === "participants" && path.length === 3) {
      return json(await setChallengeParticipants(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "fields" && path.length === 3) {
      return json(await saveChallengeFields(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "entry-types" && path.length === 3) {
      return json(await addSharedResponseType(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "libraries" && path.length === 3) {
      return json(await addChallengeLibrary(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "items" && path[3] === "preview" && path.length === 4) {
      return json(await previewListImport(session, path[1], body));
    }
    if (assignsItems) {
      return json(await assignCheckpointItems(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "items" && path[4] === "reveal" && path.length === 5) {
      return json(await revealItem(session, path[1], path[3]));
    }
    if (path[0] === "challenges" && path[2] === "items" && path.length === 3) {
      return json(await saveChallengeItems(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "checkpoints" && path.length === 3) {
      return json(await saveCheckpoints(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "metrics" && path.length === 3) {
      return json(await addMetric(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "entries" && path.length === 3) {
      return json(await saveEntry(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "transition" && path.length === 3) {
      return json(await transitionChallenge(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "duplicate" && path.length === 3) {
      return json(await duplicateChallenge(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "template" && path.length === 3) {
      return json(await setChallengeTemplate(session, path[1]));
    }
    if (path[0] === "challenges" && path[2] === "template" && path[3] === "featured" && path.length === 4) {
      return json(await setTemplateFeatured(session, path[1], body));
    }
    if (path[0] === "templates" && path[2] === "duplicate" && path.length === 3) {
      return json(await duplicateTemplate(session, path[1], body), 201);
    }
    if (path[0] === "challenges" && path[2] === "results" && path[3] === "publish" && path.length === 4) {
      const result = await publishResults(session, path[1], body);
      return json({
        ...result,
        // Only a fresh mint (first publish / rotate) hands back a token; a plain
        // re-publish keeps the existing link, which is never re-derivable.
        url: result.shareToken
          ? `${new URL(request.url).origin}/results/${encodeURIComponent(result.shareToken)}`
          : null,
      });
    }
    if (path[0] === "challenges" && path[2] === "results" && path.length === 3) {
      return json(await curateResults(session, path[1], body));
    }
    throw new ApiError(404, "not_found", "Rota não encontrada.");
  }, request);
}

export async function PATCH(request: Request): Promise<Response> {
  return handleApi(async () => {
    const path = segments(request);
    const session = await requireMutationSession(request);
    const body = await readJsonObject(request);
    if (session.user.deactivated) {
      throw new ApiError(403, "account_deactivated", "Sua conta está desativada. Reative-a para continuar.");
    }
    if (isPath(path, "account")) {
      return json(await updateAccount(session, body));
    }
    if (path[0] === "catalog" && path.length === 2) {
      return json(await updateCatalogItem(session, path[1], body));
    }
    if (path[0] === "catalog" && path[1] === "libraries" && path.length === 3) {
      return json(await updateCatalogLibrary(session, path[2], body));
    }
    if (path[0] === "catalog" && path[1] === "libraries" && path[3] === "properties" && path.length === 5) {
      return json(await updateCatalogLibraryProperty(session, path[2], path[4], body));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path.length === 3) {
      return json(await updatePersonalCatalogItem(session, path[2], body));
    }
    if (path[0] === "groups" && path.length === 2) {
      return json(await updateGroup(session, path[1], body));
    }
    if (path[0] === "groups" && path[2] === "members" && path.length === 4) {
      return json(await setGroupMemberRole(session, path[1], path[3], body));
    }
    if (path[0] === "challenges" && path[2] === "items" && path.length === 4) {
      return json(await updateChallengeItem(session, path[1], path[3], body));
    }
    if (path[0] === "challenges" && path[2] === "entry-types" && path.length === 4) {
      return json(await updateEntryTypeVisibility(session, path[1], path[3], body));
    }
    if (path[0] === "challenges" && path[2] === "expectation" && path.length === 3) {
      return json(await setExpectationEnabled(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "page-count" && path.length === 3) {
      return json(await setPageCountEnabled(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "consent" && path.length === 3) {
      return json(await setParticipantNameConsent(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "results" && path[3] === "blocks" && path.length === 4) {
      return json(await reorderResultBlocks(session, path[1], body));
    }
    if (path[0] === "challenges" && path[2] === "metrics" && path.length === 4) {
      return json(await updateMetric(session, path[1], path[3], body));
    }
    if (path[0] === "challenges" && path.length === 2) {
      return json(await updateChallenge(session, path[1], body));
    }
    if (path[0] === "entries" && path.length === 2) {
      return json(await updateEntry(session, path[1], body));
    }
    return notFound();
  }, request);
}

export async function DELETE(request: Request): Promise<Response> {
  return handleApi(async () => {
    const path = segments(request);
    const session = await requireMutationSession(request);
    if (session.user.deactivated) {
      throw new ApiError(403, "account_deactivated", "Sua conta está desativada. Reative-a para continuar.");
    }
    if (path[0] === "groups" && path.length === 2) {
      return json(await softDeleteGroup(session, path[1]));
    }
    if (path[0] === "catalog" && path.length === 2) {
      return json(await archiveCatalogItem(session, path[1]));
    }
    if (path[0] === "personal" && path[1] === "catalog" && path.length === 3) {
      return json(await archivePersonalCatalogItem(session, path[2]));
    }
    if (path[0] === "catalog" && path[1] === "libraries" && path.length === 3) {
      return json(await deleteCatalogLibrary(session, path[2], { deleteItems: new URL(request.url).searchParams.get("deleteItems") === "1" }));
    }
    if (path[0] === "groups" && path[2] === "catalog-attributes" && path.length === 4) {
      return json(await archiveGroupCatalogAttribute(session, path[1], path[3]));
    }
    if (path[0] === "personal" && path[1] === "catalog-attributes" && path.length === 3) {
      return json(await archivePersonalCatalogAttribute(session, path[2]));
    }
    if (path[0] === "challenges" && path[2] === "entry-types" && path.length === 4) {
      const params = new URL(request.url).searchParams;
      return json(await archiveEntryType(session, path[1], path[3], {
        archiveMetrics: params.get("archiveMetrics") === "1",
        deleteAnswers: params.get("deleteAnswers") === "1",
      }));
    }
    if (path[0] === "challenges" && path[2] === "libraries" && path.length === 4) {
      return json(await removeChallengeLibrary(session, path[1], path[3]));
    }
    if (path[0] === "challenges" && path[2] === "items" && path.length === 4) {
      return json(await archiveChallengeItem(session, path[1], path[3]));
    }
    if (path[0] === "challenges" && path[2] === "metrics" && path.length === 4) {
      return json(await archiveMetric(session, path[1], path[3]));
    }
    if (path[0] === "entries" && path.length === 2) {
      return json(await deleteEntry(session, path[1]));
    }
    if (path[0] === "challenges" && path[2] === "template" && path.length === 3) {
      return json(await unpublishChallengeTemplate(session, path[1]));
    }
    if (path[0] === "challenges" && path[2] === "results" && path.length === 3) {
      return json(await unpublishChallengeResults(session, path[1]));
    }
    if (path[0] === "challenges" && path.length === 2) {
      return json(await softDeleteChallenge(session, path[1]));
    }
    return notFound();
  }, request);
}
