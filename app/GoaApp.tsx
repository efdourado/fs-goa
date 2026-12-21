"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import {
  API_PATHS,
  apiRequest,
  normalizeBootstrap,
  normalizeChallenge,
  normalizeCreatedId,
  normalizeEntries,
} from "./goa/api";
import { useGoaFormat } from "./goa/format";
import { AppLocaleProvider } from "./goa/app-locale";
import { AboutScreen } from "./goa/screens/about";
import { QuickCreateScreen } from "./goa/screens/quick-create";
import { AccountScreen } from "./goa/screens/account";
import { AccountDeactivatedScreen } from "./goa/screens/account-deactivated";
import { AdminScreen } from "./goa/screens/admin";
import { PlatformScreen } from "./goa/screens/platform";
import { AuthDialog } from "./goa/screens/auth";
import { OAuthFinishScreen } from "./goa/screens/oauth-finish";
import { CreateChallengeScreen, type LeaveGuard } from "./goa/screens/create-challenge";
import { type ChallengeDraft, type ChallengeDraftForm, clearChallengeDraft, saveChallengeDraft, useChallengeDraft } from "./goa/challenge-draft";
import { DraftResume } from "./goa/draft-resume";
import { DashboardScreen } from "./goa/screens/dashboard";
import { GroupScreen } from "./goa/screens/group";
import { InviteAcceptedScreen, InviteScreen } from "./goa/screens/invite";
import { ParticipantChallengeScreen } from "./goa/screens/participant-challenge";
import { type SessionPayload, type SessionSaveResult, sessionSpecOf } from "./goa/session-log";
import { CatalogWorkspaceScreen } from "./goa/screens/catalog-workspace";
import { CsrfProvider } from "./goa/csrf";
import { PersonalTrashScreen } from "./goa/screens/personal-trash";
import { TrashView } from "./goa/trash-view";
import { TemplateDetailScreen, TemplatesScreen } from "./goa/screens/templates";
import { type BackLabel, type BackLookup, backTargetFor, isSameView, screenFromUrl, urlForScreen } from "./goa/navigation";
import type {
  AdminTab,
  BootstrapData,
  ChallengeCreationInput,
  CopyResult,
  DuplicatePayload,
  ChallengeDetail,
  Entry,
  GroupInviteResult,
  Id,
  InviteAcceptance,
  ParticipantTab,
  Screen,
} from "./goa/types";
import { CACHE_KEYS, clearCache, readCache, writeCache } from "./goa/cache";
import { challengeRequestBody } from "./goa/challenge-request";
import { prefetchCatalogShelf } from "./goa/libraries";
import { AppHeader, BackButton, Button, cx, EmptyState, FaceEmptyState, LoadingView } from "./goa/ui";
import { BottomDock, type DockTab, dockTabFor } from "./goa/bottom-dock";
import { ActivityScreen } from "./goa/screens/activity";
import { YouScreen } from "./goa/screens/you";
import { canManage, isPersonalChallenge } from "./goa/utils";
import { CreateMenu } from "./goa/create-menu";

/** Where each dock tab leads — tapping the lit one again goes back to its top. */
const DOCK_ROOTS: Record<DockTab, Screen> = {
  home: { kind: "dashboard" },
  catalog: { kind: "personal-catalog" },
  templates: { kind: "templates" },
  activity: { kind: "activity" },
  you: { kind: "you" },
};

/** The tabs' own pages: there the dock is just the tabs, no ‹. */
const DOCK_ROOT_KINDS = new Set<Screen["kind"]>(Object.values(DOCK_ROOTS).map((root) => root.kind));

export default function GoaApp() {
  return <AppLocaleProvider><GoaAppContent /></AppLocaleProvider>;
}

function GoaAppContent() {
  const t = useTranslations("app");
  const tCreate = useTranslations("createChallenge");
  const tc = useTranslations("common");
  const tNav = useTranslations("nav");
  const tTrash = useTranslations("trash");
  const tPersonalCatalog = useTranslations("personalCatalog");
  const tBack = useTranslations("backTo");
  const f = useGoaFormat();
  const fRef = useRef(f);
  fRef.current = f;
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [screen, setScreenState] = useState<Screen>({ kind: "loading" });
  // A screen that wants a say before the app leaves it (the challenge creator, to offer a draft).
  const leaveGuard = useRef<LeaveGuard | null>(null);
  const registerLeaveGuard = useCallback((guard: LeaveGuard | null) => { leaveGuard.current = guard; }, []);
  const draftUserId = bootstrap?.user?.id ?? null;
  const challengeDraft = useChallengeDraft(draftUserId);
  /** What a creator screen needs to keep, pick up and let go of the person's one draft. */
  function draftProps(target: ChallengeDraft["target"], resume: boolean) {
    const sameTarget = challengeDraft !== null && ("personal" in target
      ? "personal" in challengeDraft.target
      : "groupId" in challengeDraft.target && challengeDraft.target.groupId === target.groupId);
    return {
      initialDraft: resume && sameTarget ? challengeDraft.form : undefined,
      onKeepDraft: (form: ChallengeDraftForm) => { if (draftUserId) saveChallengeDraft(draftUserId, { target, savedAt: new Date().toISOString(), form }); },
      onClearDraft: () => { if (draftUserId) clearChallengeDraft(draftUserId); },
    };
  }
  /** Every move to another screen goes through here, so a registered guard can hold it until it's answered. */
  function setScreen(next: Screen) {
    const guard = leaveGuard.current;
    if (guard && guard(() => { leaveGuard.current = null; setScreenState(next); })) return;
    setScreenState(next);
  }
  const [pendingInviteToken, setPendingInviteToken] = useState<string | null>(null);
  const [pendingRoute, setPendingRoute] = useState<Screen | null>(null);
  // Back from Google / Apple: why it didn't sign in (`?auth_error=`), or a last step to take (`?oauth=finish`).
  const [authError, setAuthError] = useState<string | null>(null);
  // Sign in / create account open as a modal over the signed-out page.
  const [authDialog, setAuthDialog] = useState<"login" | "register" | null>(null);
  const [oauthFinish, setOAuthFinish] = useState<{ returnTo: string } | null>(null);
  // Back from connecting Google on the profile: `null` in `error` means it worked.
  const [googleLink, setGoogleLink] = useState<{ error: string | null } | null>(null);
  const oauthBoot = useRef<{ error: string | null; finishing: boolean; returnTo: string; link: { error: string | null } | null } | null>(null);
  const [resumeTemplateCopy, setResumeTemplateCopy] = useState<Id | null>(null);
  const [selectedChallenge, setSelectedChallenge] = useState<ChallengeDetail | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  // How deep the app's own history stack is (0 = the entry the visit started on), the last screen
  // synced to the URL (to tell a tab switch from a real nav), and the screen each entry shows —
  // so "Back" can tell whether the entry right behind us is the parent it wants.
  const navDepth = useRef(0);
  const syncedScreen = useRef<Screen | null>(null);
  const entryScreens = useRef<Screen[]>([]);
  // The next screen change should take the place of the current history entry instead of adding one
  // (going "up", finishing a form, deleting what you were looking at).
  const replaceNext = useRef(false);
  // Whether the screen on screen right now actually owns a pushed history entry. A screen with no URL
  // (account, auth, loading) never gets one — the address bar keeps showing whatever it showed
  // before — so popping history from there would skip past where "Back" should land.
  const currentEntryPushed = useRef(false);

  // Screens change without a page load, so the tab title follows here: the console is "Goa · gestão" (as
  // /admin's own metadata says on a cold load), everything else is "Goa".
  const inConsole = screen.kind === "platform";
  useEffect(() => {
    document.title = inConsole ? "Goa · gestão" : "Goa";
  }, [inConsole]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    // The provider round trip leaves its outcome in the query: read it once (a ref, so StrictMode's second run of
    // this effect sees it too), take it off the address bar, and act on it.
    if (!oauthBoot.current) {
      const params = new URLSearchParams(window.location.search);
      const finishReturn = params.get("return");
      oauthBoot.current = {
        error: params.get("auth_error"),
        finishing: params.get("oauth") === "finish",
        returnTo: finishReturn?.startsWith("/") && !finishReturn.startsWith("//") ? finishReturn : "/",
        link: params.get("oauth") === "linked" || params.get("link_error") ? { error: params.get("link_error") } : null,
      };
      if (oauthBoot.current.error || oauthBoot.current.finishing || oauthBoot.current.link || params.get("auth")) {
        for (const key of ["auth", "auth_error", "oauth", "link_error", "return"]) params.delete(key);
        const rest = params.toString();
        window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
      }
    }
    const { error: oauthError, finishing, returnTo: finishReturnTo, link } = oauthBoot.current;
    if (oauthError || finishing || link) {
      void Promise.resolve().then(() => {
        if (!active) return;
        if (oauthError) setAuthError(oauthError);
        if (finishing) setOAuthFinish({ returnTo: finishReturnTo });
        if (link) setGoogleLink(link);
      });
    }
    const queryToken = new URLSearchParams(window.location.search).get("invite");
    const pathMatch = window.location.pathname.match(/\/invites?\/([^/]+)/);
    const inviteToken = queryToken || (pathMatch ? decodeURIComponent(pathMatch[1]) : null);
    const routed = screenFromUrl(window.location.pathname, window.location.search);
    // A page opened straight from its address needs its catalogue too — ask for it now, beside the
    // bootstrap, instead of only once the page has drawn.
    if (!inviteToken && routed?.kind === "group") prefetchCatalogShelf({ groupId: routed.groupId });

    const PUBLIC_KINDS = new Set<Screen["kind"]>(["templates", "template", "about"]);
    const resolveScreen = (data: BootstrapData): Screen => {
      if ((oauthError || finishing) && !data.user) return { kind: "auth", mode: "login" };
      if (inviteToken) return { kind: "invite", token: inviteToken };
      if (link && data.user) return { kind: "account" };
      // A public page (gallery, template, about) opens for a logged-out visitor
      // straight from its URL — the session check comes after.
      if (routed && PUBLIC_KINDS.has(routed.kind)) return routed;
      // Signed out, the front door is the gallery — real results first, sign-in one tap away. A private page
      // opened from its address still asks to sign in.
      if (!data.user) return !routed || routed.kind === "dashboard" ? { kind: "templates" } : { kind: "auth", mode: "login" };
      return routed && routed.kind !== "invite" ? routed : { kind: "dashboard" };
    };

    // Paint from the last known bootstrap so the first screen is instant, then
    // revalidate against the database in the background.
    const cachedRaw = readCache<BootstrapData>(CACHE_KEYS.bootstrap);
    const cached = cachedRaw ? normalizeBootstrap(cachedRaw) : null;
    let revalidated = false;
    if (cached) {
      void Promise.resolve().then(() => {
        if (!active || revalidated) return;
        if (inviteToken) setPendingInviteToken(inviteToken);
        setBootstrap(cached);
        setScreen(resolveScreen(cached));
      });
    }

    apiRequest<BootstrapData | { bootstrap: BootstrapData }>(API_PATHS.bootstrap, { signal: controller.signal })
      .then((raw) => {
        if (!active) return;
        revalidated = true;
        const data = normalizeBootstrap(raw);
        writeCache(CACHE_KEYS.bootstrap, data);
        if (inviteToken) setPendingInviteToken(inviteToken);
        setBootstrap(data);
        if (!data.user && !inviteToken && routed && routed.kind !== "dashboard") {
          setPendingRoute(routed);
        }
        setScreen(resolveScreen(data));
      })
      .catch((cause: unknown) => {
        if (!active || (cause instanceof DOMException && cause.name === "AbortError")) return;
        if (!cached) setBootError(fRef.current.error(cause));
      });
    return () => { active = false; controller.abort(); };
  }, []);

  // Keep the address bar in step with the current screen so every view is shareable. A tab switch
  // within the same view — or a change flagged `replaceNext` — replaces the entry; a real navigation
  // pushes one. Each entry remembers its depth so the browser's Back and Forward keep it exact.
  useEffect(() => {
    if (screen.kind === "loading") return;
    const url = urlForScreen(screen);
    const previous = syncedScreen.current;
    syncedScreen.current = screen;
    const replace = replaceNext.current;
    replaceNext.current = false;
    if (!url) {
      // Nothing to address this screen with — see `currentEntryPushed`.
      currentEntryPushed.current = false;
      return;
    }
    if (url === window.location.pathname + window.location.search) {
      entryScreens.current[navDepth.current] = screen;
      return;
    }
    if (replace || isSameView(previous, screen)) {
      entryScreens.current[navDepth.current] = screen;
      window.history.replaceState({ goaDepth: navDepth.current }, "", url);
    } else {
      navDepth.current += 1;
      // A new push discards whatever "forward" entries there were.
      entryScreens.current.length = navDepth.current;
      entryScreens.current[navDepth.current] = screen;
      window.history.pushState({ goaDepth: navDepth.current }, "", url);
      currentEntryPushed.current = true;
    }
  }, [screen]);

  useEffect(() => {
    function onPopState(event: PopStateEvent) {
      const depth = (event.state as { goaDepth?: unknown } | null)?.goaDepth;
      navDepth.current = typeof depth === "number" ? depth : 0;
      currentEntryPushed.current = navDepth.current > 0;
      const routed = screenFromUrl(window.location.pathname, window.location.search) ?? { kind: "dashboard" as const };
      entryScreens.current[navDepth.current] = routed;
      setScreen(routed);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Where "Back" leads from the screen on show, and what its button says.
  const backLookup: BackLookup = {
    loggedIn: Boolean(bootstrap?.user),
    groupName: (groupId) => bootstrap?.groups.find((group) => group.id === groupId)?.name ?? null,
    challenge: (challengeId) => {
      const known = selectedChallenge?.id === challengeId ? selectedChallenge : bootstrap?.challenges.find((challenge) => challenge.id === challengeId);
      if (!known) return null;
      return isPersonalChallenge(known, bootstrap?.personalWorkspaceId ?? null)
        ? { groupId: null, personal: true }
        : { groupId: known.groupId ?? null, personal: false };
    },
  };
  const backTarget = backTargetFor(screen, backLookup);
  const backLabelText = (label: BackLabel) => (label.kind === "named" ? label.name : tBack(label.kind));
  const backLabel = backTarget ? backLabelText(backTarget.label) : tc("back");

  /** Moves to `next`, taking the place of the current history entry rather than stacking another. */
  function replaceScreen(next: Screen) {
    replaceNext.current = true;
    setScreen(next);
  }

  /**
   * "Back" always goes *up* to the screen's parent (see `backTargetFor`) — never to wherever the user
   * happened to be, so two screens that link to each other can't bounce. When the parent is exactly
   * the entry behind us, the entry is popped (no duplicate left in history); otherwise the current
   * entry is replaced by the parent.
   */
  function goUp() {
    const target = backTarget?.screen;
    if (!target) return;
    const behind = entryScreens.current[navDepth.current - 1];
    if (currentEntryPushed.current && navDepth.current > 0 && behind && isSameView(behind, target)) window.history.back();
    else replaceScreen(target);
  }

  // Deep links and history navigation set a challenge/admin screen without going
  // through openParticipant/openAdmin; load the detail once when that happens.
  const routedChallengeId =
    screen.kind === "challenge" || screen.kind === "admin" ? screen.challengeId : null;
  const viewerId = bootstrap?.user?.id ?? null;
  useEffect(() => {
    if (!routedChallengeId || !viewerId || detailLoading) return;
    if (selectedChallenge?.id === routedChallengeId) return;
    void loadChallenge(routedChallengeId).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routedChallengeId, viewerId]);

  async function refreshBootstrap(): Promise<BootstrapData> {
    const raw = await apiRequest<BootstrapData | { bootstrap: BootstrapData }>(API_PATHS.bootstrap);
    const data = normalizeBootstrap(raw);
    writeCache(CACHE_KEYS.bootstrap, data);
    setBootstrap(data);
    return data;
  }

  // `inPlace`: the challenge is already on screen (a reload after a save). It refreshes behind the page instead of
  // swapping it for the loading view, which would unmount whatever the person is in the middle of — a workout
  // being edited lost its rows whenever the 60-second cache had expired by the time a new exercise was added.
  async function loadChallenge(challengeId: Id, { inPlace = false }: { inPlace?: boolean } = {}): Promise<ChallengeDetail> {
    const cached = inPlace ? null : readCache<{ challenge: ChallengeDetail; entries: Entry[] }>(CACHE_KEYS.challenge(challengeId));
    if (cached) {
      setSelectedChallenge(cached.challenge);
      setEntries(cached.entries);
      setDetailError(null);
    } else if (!inPlace) {
      setDetailLoading(true);
      setDetailError(null);
    }
    try {
      const [rawChallenge, rawEntries] = await Promise.all([
        apiRequest<ChallengeDetail | { challenge: ChallengeDetail }>(API_PATHS.challenge(challengeId)),
        apiRequest<Entry[] | { entries: Entry[] }>(API_PATHS.entries(challengeId)),
      ]);
      const challenge = normalizeChallenge(rawChallenge);
      const nextEntries = normalizeEntries(rawEntries);
      setSelectedChallenge(challenge);
      setEntries(nextEntries);
      writeCache(CACHE_KEYS.challenge(challengeId), { challenge, entries: nextEntries });
      return challenge;
    } catch (cause) {
      // In place, the caller reports the failure; the page it was showing stays up.
      if (!cached && !inPlace) setDetailError(f.error(cause));
      throw cause;
    } finally {
      if (!inPlace) setDetailLoading(false);
    }
  }

  async function reloadSelected(): Promise<void> {
    if (selectedChallenge) await loadChallenge(selectedChallenge.id, { inPlace: true });
  }

  async function authenticate(mode: "login" | "register", payload: Record<string, string>) {
    if (!bootstrap) throw new Error(t("bootstrapNotLoaded"));
    await apiRequest(API_PATHS.auth[mode], {
      method: "POST",
      body: payload,
      csrfToken: bootstrap.csrfToken,
    });
    const data = await refreshBootstrap();
    if (!data.user) throw new Error(t("sessionNotCreated"));
    setAuthDialog(null);
    setAuthError(null);
    if (pendingInviteToken) {
      try {
        const invitation = await apiRequest<InviteAcceptance>(API_PATHS.invite(pendingInviteToken), {
          method: "POST",
          body: {},
          csrfToken: data.csrfToken,
        });
        setPendingInviteToken(null);
        await refreshBootstrap();
        setScreen({ kind: "invite-success", invitation });
      } catch {
        // Surface the reason (expired, revoked, exhausted) on the invite screen.
        setScreen({ kind: "invite", token: pendingInviteToken });
      }
      return;
    }
    const next = pendingRoute ?? { kind: "dashboard" as const };
    setPendingRoute(null);
    setScreen(next);
  }

  async function logout() {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.auth.logout, { method: "POST", body: {}, csrfToken: bootstrap.csrfToken });
    clearCache();
    const data = await refreshBootstrap();
    setSelectedChallenge(null);
    setEntries([]);
    setPendingRoute(null);
    setResumeTemplateCopy(null);
    setScreen({ kind: "auth", mode: "login" });
    if (data.user) throw new Error(t("sessionNotEnded"));
  }

  async function saveAccount(payload: Record<string, unknown>) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.account, { method: "PATCH", body: payload, csrfToken: bootstrap.csrfToken });
    await refreshBootstrap();
  }

  /** Off to Google and back to the profile (`googleLink`). */
  async function connectGoogle() {
    if (!bootstrap) return;
    const { url } = await apiRequest<{ url: string }>(API_PATHS.accountGoogle, { method: "POST", body: {}, csrfToken: bootstrap.csrfToken });
    window.location.assign(url);
  }

  async function setNameConsent(challengeId: Id, consent: boolean) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.nameConsent(challengeId), { method: "PATCH", body: { nameConsent: consent }, csrfToken: bootstrap.csrfToken });
    void refreshBootstrap().catch(() => undefined);
  }

  async function deleteAccountPermanently(password: string) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.accountDelete, { method: "POST", body: { password }, csrfToken: bootstrap.csrfToken });
    clearCache();
    setSelectedChallenge(null);
    setEntries([]);
    setPendingRoute(null);
    setResumeTemplateCopy(null);
    await refreshBootstrap();
    setScreen({ kind: "auth", mode: "login" });
  }

  async function deactivateAccount() {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.accountDeactivate, { method: "POST", body: {}, csrfToken: bootstrap.csrfToken });
    clearCache();
    setSelectedChallenge(null);
    setEntries([]);
    await refreshBootstrap();
    setScreen({ kind: "auth", mode: "login" });
  }

  async function reactivateAccount() {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.accountReactivate, { method: "POST", body: {}, csrfToken: bootstrap.csrfToken });
    const data = await refreshBootstrap();
    setScreen(data.user ? { kind: "dashboard" } : { kind: "auth", mode: "login" });
  }

  function openParticipant(challengeId: Id, requestedTab?: ParticipantTab) {
    // Land on Today — where you log. A closed challenge has nothing left to log, so it opens on its Results.
    const closed = bootstrap?.challenges.find((challenge) => challenge.id === challengeId)?.status === "closed";
    setScreen({ kind: "challenge", challengeId, tab: requestedTab ?? (closed ? "results" : "today") });
  }

  function openAdmin(challengeId: Id, tab: AdminTab = "overview") {
    setScreen({ kind: "admin", challengeId, tab });
  }

  function goToAuthFrom(next: Screen) {
    setPendingRoute(next);
    if (next.kind === "template") setResumeTemplateCopy(next.challengeId);
    setAuthDialog("login");
  }

  /** Makes the group and hands back its id, refreshed bootstrap included — no navigation, for a caller with its own next step (quick-create). */
  async function createGroupAndGetId(name: string): Promise<Id | null> {
    if (!bootstrap) return null;
    const response = await apiRequest<unknown>(API_PATHS.groups, { method: "POST", body: { name }, csrfToken: bootstrap.csrfToken });
    const groupId = normalizeCreatedId(response);
    const data = await refreshBootstrap();
    return groupId ?? data.groups.find((group) => group.name === name)?.id ?? null;
  }

  async function createGroup(name: string) {
    const resolvedId = await createGroupAndGetId(name);
    if (resolvedId) setScreen({ kind: "group", groupId: resolvedId });
  }

  /** Building a challenge by hand, for someone: just you, one of your groups, or a group made right now. */
  async function createManuallyFor(target: { personal: true } | { groupId: Id } | { newGroup: string }) {
    if ("personal" in target) { setScreen({ kind: "create-personal-challenge" }); return; }
    const groupId = "groupId" in target ? target.groupId : await createGroupAndGetId(target.newGroup);
    if (!groupId) throw new Error(t("groupWithoutId"));
    setScreen({ kind: "create-challenge", groupId });
  }

  /** "+ Create" (a new challenge, asked how and for whom, or a new group): the header's on a computer, Home's on a phone. */
  function createMenu(variant: "header" | "round") {
    if (!bootstrap?.user) return null;
    const standardGroups = bootstrap.groups.filter((group) => group.kind !== "personal");
    const owned = standardGroups.filter((group) => group.role === "owner").length;
    const canCreateGroup = owned < bootstrap.limits.groupsPerOwner && standardGroups.length < bootstrap.limits.groupsPerMember;
    return (
      <CreateMenu
        variant={variant}
        groups={standardGroups.filter((group) => canManage(group.role))}
        canCreateGroup={canCreateGroup}
        onQuickCreate={() => setScreen({ kind: "quick-create" })}
        onCreateManually={createManuallyFor}
        onCreateGroup={createGroup}
      />
    );
  }

  async function updateGroup(groupId: Id, payload: { name: string; description: string }) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.group(groupId), {
      method: "PATCH",
      body: payload,
      csrfToken: bootstrap.csrfToken,
    });
    await refreshBootstrap();
  }

  async function deleteGroup(groupId: Id) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.group(groupId), { method: "DELETE", csrfToken: bootstrap.csrfToken });
    await refreshBootstrap();
    replaceScreen({ kind: "dashboard" });
  }

  async function leaveGroup(groupId: Id) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.groupLeave(groupId), {
      method: "POST",
      body: {},
      csrfToken: bootstrap.csrfToken,
    });
    await refreshBootstrap();
    replaceScreen({ kind: "dashboard" });
  }

  async function removeMember(groupId: Id, userId: Id) {
    if (!bootstrap) return;
    await apiRequest(`${API_PATHS.groupMember(groupId, userId)}/remove`, { method: "POST", body: {}, csrfToken: bootstrap.csrfToken });
    await refreshBootstrap();
  }

  async function setMemberRole(groupId: Id, userId: Id, role: "admin" | "participant" | "owner") {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.groupMember(groupId, userId), {
      method: "PATCH",
      body: { role },
      csrfToken: bootstrap.csrfToken,
    });
    await refreshBootstrap();
  }

  async function respondToMemberRequest(requestId: Id, action: "accept" | "decline") {
    if (!bootstrap) return;
    await apiRequest(
      action === "accept" ? API_PATHS.memberRequestAccept(requestId) : API_PATHS.memberRequestDecline(requestId),
      { method: "POST", body: {}, csrfToken: bootstrap.csrfToken },
    );
    await refreshBootstrap();
  }

  async function inviteGroupMember(groupId: Id, username: string, csrfToken: string) {
    const result = await apiRequest<GroupInviteResult>(API_PATHS.groupMembers(groupId), {
      method: "POST",
      body: { username },
      csrfToken,
    });
    await refreshBootstrap().catch(() => undefined);
    return result;
  }

  async function cancelMemberRequest(requestId: Id) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.memberRequestCancel(requestId), { method: "POST", body: {}, csrfToken: bootstrap.csrfToken });
    await refreshBootstrap();
  }

  async function deleteChallenge(challengeId: Id, groupId?: Id) {
    if (!bootstrap) return;
    await apiRequest(API_PATHS.challenge(challengeId), { method: "DELETE", csrfToken: bootstrap.csrfToken });
    await refreshBootstrap();
    replaceScreen(groupId ? { kind: "group", groupId } : { kind: "dashboard" });
  }

  async function createChallenge(target: { groupId: Id } | { personal: true }, input: ChallengeCreationInput, options: { launch?: boolean } = {}) {
    if (!bootstrap) return;
    const body = challengeRequestBody(input);
    const created = await apiRequest<unknown>(
      "personal" in target ? API_PATHS.personalChallenges : API_PATHS.groupChallenges(target.groupId),
      { method: "POST", csrfToken: bootstrap.csrfToken, body },
    );
    const challengeId = normalizeCreatedId(created);
    if (!challengeId) throw new Error(t("draftWithoutId"));

    await refreshBootstrap();
    // A living list is born active with its items already in — drop the owner
    // straight into the list, not the (mostly empty) admin setup.
    const isList = typeof created === "object" && created !== null
      && (created as { kind?: string }).kind === "list";
    // The quick path goes live at once and lands on Today; anything activation still needs falls back to setup.
    if (options.launch && !isList) {
      const launched = await apiRequest(API_PATHS.transition(challengeId), { method: "POST", body: { status: "active" }, csrfToken: bootstrap.csrfToken })
        .then(() => true, () => false);
      if (launched) {
        await refreshBootstrap();
        replaceScreen({ kind: "challenge", challengeId, tab: "today" });
        return;
      }
    }
    // The finished form gives way to the new challenge — Back never returns to an empty wizard.
    replaceScreen(isList ? { kind: "challenge", challengeId, tab: "today" } : { kind: "admin", challengeId, tab: "overview" });
  }

  async function mutateChallenge(path: string, body: unknown, method: "POST" | "PATCH" | "DELETE" = "POST") {
    if (!bootstrap) return;
    await apiRequest(path, { method, body, csrfToken: bootstrap.csrfToken });
    // The open challenge is what the user is looking at; refresh it before
    // releasing the caller. Dashboard counts can catch up in the background.
    await reloadSelected();
    void refreshBootstrap().catch(() => undefined);
  }

  // Same refresh contract as `mutateChallenge`, but hands the parsed response
  // back — the showcase publish needs the returned share URL.
  async function mutateChallengeReturning<T>(path: string, body: unknown, method: "POST" | "PATCH" | "DELETE" = "POST"): Promise<T | undefined> {
    if (!bootstrap) return undefined;
    const result = await apiRequest<T>(path, { method, body, csrfToken: bootstrap.csrfToken });
    await reloadSelected();
    void refreshBootstrap().catch(() => undefined);
    return result;
  }

  /** The groups a challenge can be copied to: the others this person manages, with how full each is. */
  function challengeCopyTargets(challenge: ChallengeDetail) {
    return bootstrap!.groups.filter((candidate) => candidate.id !== challenge.groupId && candidate.kind !== "personal" && canManage(candidate.role)).map((candidate) => ({ id: candidate.id, name: candidate.name, challengeCount: bootstrap!.challenges.filter((item) => item.groupId === candidate.id).length, challengeLimit: bootstrap!.limits.challengesPerGroup }));
  }

  async function duplicateChallenge(payload: DuplicatePayload): Promise<CopyResult> {
    if (!bootstrap || !selectedChallenge) return { challengeId: null };
    const response = await apiRequest<unknown>(API_PATHS.duplicate(selectedChallenge.id), { method: "POST", body: payload, csrfToken: bootstrap.csrfToken });
    const challengeId = normalizeCreatedId(response);
    await refreshBootstrap();
    return { challengeId };
  }

  async function saveEntry(
    itemId: Id | null,
    values: Record<Id, unknown>,
    entry?: Entry,
    occurredOn?: string | null,
    entryTypeId?: Id,
    checkpointId?: Id | null,
    options?: { expectedUpdatedAt?: string | null },
  ) {
    if (!bootstrap || !selectedChallenge) return;
    // A shared answer says which version it last saw (`null` = "none yet"), so a
    // concurrent change is refused instead of silently overwritten.
    const guard = options && Object.hasOwn(options, "expectedUpdatedAt") ? { expectedUpdatedAt: options.expectedUpdatedAt } : {};
    if (entry) {
      await apiRequest(API_PATHS.entry(entry.id), { method: "PATCH", body: { values, ...guard }, csrfToken: bootstrap.csrfToken });
    } else {
      await apiRequest(API_PATHS.entries(selectedChallenge.id), {
        method: "POST",
        // `null` is meaningful — an entry saved with no date — so only an
        // `undefined` argument drops the key and lets the server assume today.
        body: {
          itemId,
          values,
          ...(occurredOn !== undefined ? { occurredOn } : {}),
          ...(entryTypeId ? { entryTypeId } : {}),
          ...(checkpointId !== undefined ? { checkpointId } : {}),
          ...guard,
        },
        csrfToken: bootstrap.csrfToken,
      });
    }
    // The open challenge is what the user is looking at; refresh it before
    // releasing the caller. Dashboard/group progress counts catch up in the
    // background — otherwise navigating back right after saving shows stale
    // numbers until something else happens to trigger a refresh.
    await reloadSelected();
    void refreshBootstrap().catch(() => undefined);
  }

  /** One check-in with its records (a workout): a new one, or — with `entry` — the whole check-in rewritten as the form shows it. */
  async function saveSession(payload: SessionPayload, entry?: Entry): Promise<SessionSaveResult> {
    if (!bootstrap || !selectedChallenge) throw new Error("no challenge");
    const spec = sessionSpecOf(selectedChallenge);
    if (!spec) throw new Error("no session type");
    const saved = await apiRequest<SessionSaveResult>(entry ? API_PATHS.entry(entry.id) : API_PATHS.entries(selectedChallenge.id), {
      method: entry ? "PATCH" : "POST",
      body: entry ? payload : { entryTypeId: spec.visit.id, ...payload },
      csrfToken: bootstrap.csrfToken,
    });
    // A refresh failure must not make a committed workout look like a failed
    // create. Give the form its saved ids regardless of the subsequent reads.
    await reloadSelected().catch(() => undefined);
    void refreshBootstrap().catch(() => undefined);
    return saved;
  }

  /** Adds one item to the open challenge (a workout's new exercise) and hands back its id, with the challenge already refreshed. */
  async function addSessionItem(title: string): Promise<Id> {
    if (!bootstrap || !selectedChallenge) throw new Error("no challenge");
    const created = await apiRequest<{ itemIds?: Id[]; id?: Id }>(API_PATHS.items(selectedChallenge.id), {
      method: "POST", body: { items: [{ title }] }, csrfToken: bootstrap.csrfToken,
    });
    await reloadSelected();
    const itemId = created.itemIds?.[0] ?? created.id;
    if (!itemId) throw new Error("no item id");
    return itemId;
  }

  if (bootError && !bootstrap) {
    return (
      <main className="grid min-h-screen place-items-center px-5">
        <FaceEmptyState title={t("bootTitle")} compact />
      </main>
    );
  }
  if (!bootstrap || screen.kind === "loading") return <LoadingView />;

  if (!bootstrap.user) {
    // Signed out, sign in / create account is a modal over the page the person is on (the gallery when the
    // address itself needs an account).
    const openAuth = (mode: "login" | "register") => setAuthDialog(mode);
    let page: ReactNode;
    if (screen.kind === "invite") {
      page = <InviteScreen token={screen.token} user={null} csrfToken={bootstrap.csrfToken} onNeedAuth={openAuth} onAccepted={async () => undefined} onOpenGroup={() => undefined} onOpenChallenge={() => undefined} onHome={() => { setPendingInviteToken(null); setScreen({ kind: "templates" }); }} />;
    } else if (screen.kind === "template") {
      page = <TemplateDetailScreen user={null} challengeId={screen.challengeId} groups={[]} csrfToken={bootstrap.csrfToken} onBack={goUp} backLabel={backLabel} onSignIn={() => goToAuthFrom(screen)} onRegister={() => openAuth("register")} onDuplicated={() => undefined} />;
    } else if (screen.kind === "about") {
      page = <AboutScreen onBack={goUp} backLabel={backLabel} />;
    } else {
      page = <TemplatesScreen user={null} onOpen={(id) => setScreen({ kind: "template", challengeId: id })} onBack={goUp} backLabel={backLabel} onSignIn={() => openAuth("login")} onRegister={() => openAuth("register")} onEmpty={() => setAuthDialog((open) => open ?? "login")} />;
    }
    const authMode = authDialog ?? (screen.kind === "auth" ? screen.mode : null);
    const closeAuth = () => {
      setAuthDialog(null);
      setAuthError(null);
      if (screen.kind === "auth") replaceScreen({ kind: "templates" });
    };
    const providers = (["google", "apple"] as const).filter((provider) => bootstrap.authProviders?.[provider]);
    const oauthReturn = pendingInviteToken ? `/invites/${encodeURIComponent(pendingInviteToken)}` : (pendingRoute && urlForScreen(pendingRoute)) || "/";
    return (
      <>
        {page}
        {oauthFinish ? (
          <OAuthFinishScreen returnTo={oauthFinish.returnTo} onCancel={() => { setOAuthFinish(null); setAuthDialog("login"); }} />
        ) : authMode ? (
          <AuthDialog key={`${authMode}:${authError ?? ""}`} initialMode={authMode} initialError={authError} providers={providers} returnTo={oauthReturn} invitePending={Boolean(pendingInviteToken)} onAuthenticated={authenticate} onClose={closeAuth} onShowInvite={pendingInviteToken ? () => { setAuthDialog(null); setScreen({ kind: "invite", token: pendingInviteToken }); } : undefined} onShowTemplates={() => { setAuthDialog(null); setAuthError(null); setScreen({ kind: "templates" }); }} />
        ) : null}
      </>
    );
  }

  const user = bootstrap.user;
  const selectedGroup = screen.kind === "group" || screen.kind === "create-challenge"
    || screen.kind === "group-catalog" || screen.kind === "group-trash"
    ? bootstrap.groups.find((group) => group.id === screen.groupId)
    : selectedChallenge ? bootstrap.groups.find((group) => group.id === selectedChallenge.groupId) : undefined;
  const selectedRole = selectedChallenge?.viewerRole ?? selectedGroup?.role;

  let content: ReactNode;
  if (user.deactivated) {
    content = <AccountDeactivatedScreen onReactivate={reactivateAccount} onLogout={logout} />;
  } else if (screen.kind === "account") {
    content = <AccountScreen user={user} challenges={bootstrap.challenges} onBack={goUp} backLabel={backLabel} onSaveProfile={saveAccount} onConnectGoogle={bootstrap.authProviders?.google ? connectGoogle : undefined} googleLink={googleLink} onGoogleLinkSeen={() => setGoogleLink(null)} onChangePassword={saveAccount} onSetNameConsent={setNameConsent} onDeactivate={deactivateAccount} onDeletePermanently={deleteAccountPermanently} />;
  } else if (screen.kind === "personal-trash") {
    content = <PersonalTrashScreen csrfToken={bootstrap.csrfToken} onBack={goUp} backLabel={backLabel} onChanged={() => { void refreshBootstrap(); }} />;
  } else if (screen.kind === "group-trash" && selectedGroup && canManage(selectedGroup.role)) {
    content = (
      <main className="mx-auto max-w-4xl px-4 py-8 pb-24 sm:px-6 sm:py-12">
        <BackButton onClick={goUp} label={backLabel} className="mb-6" />
        <TrashView scope={{ groupId: selectedGroup.id }} csrfToken={bootstrap.csrfToken} onChanged={() => { void refreshBootstrap(); }} title={tTrash("groupTitle")} description={tTrash("groupSubtitle")} />
      </main>
    );
  } else if (screen.kind === "invite") {
    content = <InviteScreen key={screen.token} token={screen.token} user={user} csrfToken={bootstrap.csrfToken} onNeedAuth={() => undefined} onAccepted={async (invitation) => { setPendingInviteToken(null); await refreshBootstrap(); setScreen({ kind: "invite-success", invitation }); }} onOpenGroup={(groupId) => { setPendingInviteToken(null); setScreen({ kind: "group", groupId }); }} onOpenChallenge={(challengeId) => { setPendingInviteToken(null); openParticipant(challengeId); }} onHome={() => { setPendingInviteToken(null); setScreen({ kind: "dashboard" }); }} />;
  } else if (screen.kind === "invite-success") {
    const invitation = screen.invitation;
    content = <InviteAcceptedScreen invitation={invitation} onContinue={() => { if (invitation.challengeId) openParticipant(invitation.challengeId); else setScreen({ kind: "group", groupId: invitation.groupId }); }} />;
  } else if (screen.kind === "templates") {
    content = <TemplatesScreen user={user} onOpen={(id) => setScreen({ kind: "template", challengeId: id })} onBack={goUp} backLabel={backLabel} onSignIn={() => undefined} />;
  } else if (screen.kind === "template") {
    content = <TemplateDetailScreen key={screen.challengeId} user={user} challengeId={screen.challengeId} groups={bootstrap.groups.filter((candidate) => candidate.kind !== "personal")} csrfToken={bootstrap.csrfToken} autoCopy={resumeTemplateCopy === screen.challengeId} onBack={() => { setResumeTemplateCopy(null); goUp(); }} backLabel={backLabel} onSignIn={() => undefined} onDuplicated={async (result) => { setResumeTemplateCopy(null); await refreshBootstrap(); openAdmin(result.challengeId); }} onUnpublished={async () => { await refreshBootstrap(); setScreen({ kind: "templates" }); }} />;
  } else if (screen.kind === "about") {
    content = <AboutScreen onBack={goUp} backLabel={backLabel} />;
  } else if (screen.kind === "you") {
    content = <YouScreen user={user} challengeCount={bootstrap.challenges.length} groupCount={bootstrap.groups.filter((group) => group.kind !== "personal").length} onAccount={() => setScreen({ kind: "account" })} onTemplates={() => setScreen({ kind: "templates" })} onTrash={() => setScreen({ kind: "personal-trash" })} onAbout={() => setScreen({ kind: "about" })} onAdmin={() => setScreen({ kind: "platform", section: "summary" })} onLogout={logout} />;
  } else if (screen.kind === "platform" && user.platformAdmin) {
    content = <PlatformScreen section={screen.section} onSection={(section) => setScreen({ kind: "platform", section })} viewerId={user.id} csrfToken={bootstrap.csrfToken} onBack={goUp} backLabel={backLabel} />;
  } else if (screen.kind === "activity") {
    content = <ActivityScreen notifications={bootstrap.memberRequests ?? []} onAcceptRequest={(id) => respondToMemberRequest(id, "accept")} onDeclineRequest={(id) => respondToMemberRequest(id, "decline")} />;
  } else if (screen.kind === "quick-create") {
    content = <QuickCreateScreen currentUserId={user.id} groups={bootstrap.groups} into={screen.into} onBack={goUp} backLabel={backLabel} onCreateGroup={createGroupAndGetId} onSubmit={(target, input) => createChallenge(target, input, { launch: true })} />;
  } else if (screen.kind === "group" && selectedGroup) {
    content = <GroupScreen key={selectedGroup.id} group={selectedGroup} challenges={bootstrap.challenges.filter((challenge) => challenge.groupId === selectedGroup.id)} challengeLimit={bootstrap.limits.challengesPerGroup} pendingRequests={selectedGroup.pendingRequests ?? []} onBack={goUp} backLabel={backLabel} onCreateChallenge={() => setScreen({ kind: "create-challenge", groupId: selectedGroup.id })} onQuickCreate={() => setScreen({ kind: "quick-create", into: { groupId: selectedGroup.id } })} onOpenChallenge={(id) => openParticipant(id)} onOpenCatalog={() => setScreen({ kind: "group-catalog", groupId: selectedGroup.id })} onCreateInvite={async (payload) => apiRequest<{ id?: string; token?: string; url?: string }>(API_PATHS.groupInvites(selectedGroup.id), { method: "POST", body: payload, csrfToken: bootstrap.csrfToken })} onInviteByUsername={(username) => inviteGroupMember(selectedGroup.id, username, bootstrap.csrfToken)} onCancelRequest={cancelMemberRequest} onUpdateGroup={(payload) => updateGroup(selectedGroup.id, payload)} onDeleteGroup={canManage(selectedGroup.role) ? () => deleteGroup(selectedGroup.id) : undefined} onLeaveGroup={selectedGroup.role === "owner" ? undefined : () => leaveGroup(selectedGroup.id)} onSetMemberRole={selectedGroup.role === "owner" ? (userId, role) => setMemberRole(selectedGroup.id, userId, role) : undefined} onRemoveMember={canManage(selectedGroup.role) ? (userId) => removeMember(selectedGroup.id, userId) : undefined} />;
  } else if (screen.kind === "group-catalog" && selectedGroup) {
    content = <CatalogWorkspaceScreen key={selectedGroup.id} scope={{ groupId: selectedGroup.id }} title={t("groupCatalogTitle", { name: selectedGroup.name })} canManage={canManage(selectedGroup.role)} members={selectedGroup.members ?? []} onBack={goUp} backLabel={backLabel} />;
  } else if (screen.kind === "personal-catalog") {
    content = <CatalogWorkspaceScreen key="personal" scope="personal" title={tPersonalCatalog("title")} canManage members={[]} onBack={goUp} backLabel={backLabel} />;
  } else if (screen.kind === "create-challenge" && selectedGroup && canManage(selectedGroup.role)) {
    content = <CreateChallengeScreen key={`${selectedGroup.id}${screen.resume ? ":draft" : ""}`} group={selectedGroup} onBack={goUp} backLabel={backLabel} onCreate={(input) => createChallenge({ groupId: selectedGroup.id }, input)} {...draftProps({ groupId: selectedGroup.id }, Boolean(screen.resume))} registerLeaveGuard={registerLeaveGuard} />;
  } else if (screen.kind === "create-personal-challenge") {
    content = <CreateChallengeScreen key={screen.resume ? "personal:draft" : "personal"} personal onBack={goUp} backLabel={backLabel} onCreate={(input) => createChallenge({ personal: true }, input)} {...draftProps({ personal: true }, Boolean(screen.resume))} registerLeaveGuard={registerLeaveGuard} />;
  } else if ((screen.kind === "challenge" || screen.kind === "admin") && (detailLoading || !selectedChallenge || selectedChallenge.id !== screen.challengeId)) {
    content = detailError ? <main className="mx-auto max-w-2xl px-5 py-16"><FaceEmptyState title={t("detailError")} /></main> : <LoadingView label={tc("loadingChallenge")} />;
  } else if (screen.kind === "challenge" && selectedChallenge) {
    const copyTargets = challengeCopyTargets(selectedChallenge);
    content = <ParticipantChallengeScreen key={selectedChallenge.id} challenge={selectedChallenge} entries={entries} user={user} itemTools={canManage(selectedRole) ? {
      members: selectedGroup?.members ?? [],
      scope: selectedGroup ? { groupId: selectedGroup.id } : "personal",
      onAdd: (items) => mutateChallenge(API_PATHS.items(selectedChallenge.id), { items }),
    } : undefined} tab={screen.tab} onTab={(tab) => setScreen({ ...screen, tab })} onBack={goUp} backLabel={backLabel} onAdmin={canManage(selectedRole) ? () => openAdmin(selectedChallenge.id) : undefined} duplicateTargets={canManage(selectedRole) ? copyTargets : undefined} onDuplicate={canManage(selectedRole) ? duplicateChallenge : undefined} onOpenCopy={(challengeId) => openAdmin(challengeId)} onDeleteChallenge={canManage(selectedRole) ? () => deleteChallenge(selectedChallenge.id, selectedGroup?.id) : undefined} onSaveEntry={saveEntry} onSaveSession={saveSession} onAddSessionItem={canManage(selectedRole) ? addSessionItem : undefined} onDeleteEntry={(entryId) => mutateChallenge(API_PATHS.entry(entryId), undefined, "DELETE")} onReload={reloadSelected} onRevealItem={(itemId) => mutateChallenge(API_PATHS.itemReveal(selectedChallenge.id, itemId), {})} invite={canManage(selectedRole) && selectedGroup && selectedGroup.kind !== "personal" && selectedChallenge.status === "active" ? {
      groupName: selectedGroup.name,
      onCreate: (payload) => apiRequest<{ id?: string; token?: string; url?: string }>(API_PATHS.groupInvites(selectedGroup.id), { method: "POST", body: payload, csrfToken: bootstrap.csrfToken }),
    } : undefined} onCreateChallengeInvite={canManage(selectedRole) && selectedChallenge.groupId ? async () => {
      const created = await apiRequest<{ token?: string; url?: string }>(API_PATHS.groupInvites(selectedChallenge.groupId!), { method: "POST", body: { expiresInDays: 7, maxUses: 20, challengeId: selectedChallenge.id }, csrfToken: bootstrap.csrfToken });
      return created.url ?? `${window.location.origin}/invites/${encodeURIComponent(created.token ?? "")}`;
    } : undefined} />;
  } else if (screen.kind === "admin" && selectedChallenge && canManage(selectedRole)) {
    content = <AdminScreen key={selectedChallenge.id} challenge={selectedChallenge} entries={entries} itemTools={{members: selectedGroup?.members ?? [], scope: selectedGroup ? {groupId: selectedGroup.id} : "personal", onAdd: (items) => mutateChallenge(API_PATHS.items(selectedChallenge.id), {items}), onUpdate: (id, payload) => mutateChallenge(API_PATHS.item(selectedChallenge.id, id), payload, "PATCH"), onRemove: (id) => mutateChallenge(API_PATHS.item(selectedChallenge.id, id), undefined, "DELETE")}} group={selectedGroup} tab={screen.tab} onTab={(tab) => setScreen({ ...screen, tab })} onBack={goUp} backLabel={backLabel} onSaveMetric={(id, payload) => mutateChallenge(id ? API_PATHS.metric(selectedChallenge.id, id) : API_PATHS.metrics(selectedChallenge.id), payload, id ? "PATCH" : "POST")} onDeleteMetric={(id) => mutateChallenge(API_PATHS.metric(selectedChallenge.id, id), undefined, "DELETE")} onSaveBasics={(payload) => mutateChallengeReturning<{ linkRotated?: boolean }>(API_PATHS.challenge(selectedChallenge.id), payload, "PATCH")} onTransition={(status) => mutateChallenge(API_PATHS.transition(selectedChallenge.id), { status })} isPlatformAdmin={Boolean(user.platformAdmin)} onPublishTemplate={() => mutateChallenge(API_PATHS.challengeTemplate(selectedChallenge.id), {}, "POST")} onUnpublishTemplate={() => mutateChallenge(API_PATHS.challengeTemplate(selectedChallenge.id), undefined, "DELETE")} onSaveParticipants={(participantIds) => mutateChallenge(API_PATHS.participants(selectedChallenge.id), { replace: true, participantIds })} onRenameEntryType={(entryTypeId, name) => mutateChallenge(API_PATHS.entryType(selectedChallenge.id, entryTypeId), { name }, "PATCH")} onSaveFields={(entryTypeId, fields, deleteAnswers) => mutateChallenge(API_PATHS.fields(selectedChallenge.id), { ...(entryTypeId ? { entryTypeId } : {}), replace: true, archiveMissing: true, ...(deleteAnswers ? { deleteAnswers: true } : {}), fields })} onSetExpectation={(enabled) => mutateChallenge(API_PATHS.expectation(selectedChallenge.id), { enabled }, "PATCH")} onSetPageCount={(enabled) => mutateChallenge(API_PATHS.pageCount(selectedChallenge.id), { enabled }, "PATCH")} onAddSharedResponse={(payload) => mutateChallenge(API_PATHS.entryTypes(selectedChallenge.id), payload)} onRemoveEntryType={(entryTypeId, confirmed) => mutateChallenge(`${API_PATHS.entryType(selectedChallenge.id, entryTypeId)}${[confirmed.archiveMetrics ? "archiveMetrics=1" : "", confirmed.deleteAnswers ? "deleteAnswers=1" : ""].filter(Boolean).map((part, index) => `${index ? "&" : "?"}${part}`).join("")}`, undefined, "DELETE")} onSaveSharedPolicy={(entryTypeId, sharedEditPolicy) => mutateChallenge(API_PATHS.entryType(selectedChallenge.id, entryTypeId), { sharedEditPolicy }, "PATCH")} onSaveCheckpoints={(checkpoints) => mutateChallenge(API_PATHS.checkpoints(selectedChallenge.id), { checkpoints })} onAssignCheckpointItems={(assignments) => mutateChallenge(API_PATHS.itemsAssign(selectedChallenge.id), { assignments })} onPublishResult={(payload) => mutateChallengeReturning<{ url?: string | null; publishedAt?: string; anonymized?: boolean }>(API_PATHS.resultsPublish(selectedChallenge.id), payload)} onUnpublishResult={() => mutateChallenge(API_PATHS.results(selectedChallenge.id), undefined, "DELETE")} csrfToken={bootstrap.csrfToken} />;
  } else if (screen.kind === "admin" || screen.kind === "create-challenge") {
    content = <main className="mx-auto max-w-2xl px-5 py-16"><EmptyState title={t("adminUnavailableTitle")} action={<Button onClick={() => setScreen({ kind: "dashboard" })}>{t("backToStart")}</Button>} /></main>;
  } else {
    content = <DashboardScreen user={user} groups={bootstrap.groups} challenges={bootstrap.challenges} personalWorkspaceId={bootstrap.personalWorkspaceId} limits={bootstrap.limits} onOpenGroup={(groupId) => setScreen({ kind: "group", groupId })} onOpenChallenge={(id) => openParticipant(id)} onOpenAdmin={(id) => openAdmin(id)} onCreateGroup={createGroup} onQuickCreate={() => setScreen({ kind: "quick-create" })} onQuickCreatePersonal={() => setScreen({ kind: "quick-create", into: "personal" })} onCreatePersonalChallenge={() => setScreen({ kind: "create-personal-challenge" })} onCreateManually={createManuallyFor} onOpenTemplate={(id) => setScreen({ kind: "template", challengeId: id })} createAction={createMenu("round")} />;
  }

  const dockTab = user.deactivated ? null : dockTabFor(screen);

  // The one half-made challenge this person left (kept in this browser), and the way back into it.
  const draftGroup = challengeDraft && "groupId" in challengeDraft.target
    ? bootstrap.groups.find((group) => "groupId" in challengeDraft.target && group.id === challengeDraft.target.groupId) ?? null
    : null;
  const draftOpenable = Boolean(challengeDraft) && ("personal" in (challengeDraft?.target ?? {}) || (draftGroup !== null && canManage(draftGroup.role)));
  const onCreator = screen.kind === "create-challenge" || screen.kind === "create-personal-challenge";

  return (
    <CsrfProvider token={bootstrap.csrfToken}>
    <div className="flex min-h-screen flex-col bg-[var(--canvas)] text-[var(--ink)]">
      <AppHeader user={user} notifications={bootstrap.memberRequests} onHome={() => setScreen({ kind: "dashboard" })} onOpenYou={() => setScreen({ kind: "you" })} onOpenCatalog={() => setScreen({ kind: "personal-catalog" })} onOpenTemplates={() => setScreen({ kind: "templates" })} onOpenAbout={() => setScreen({ kind: "about" })} onLogout={logout} onAcceptRequest={(id) => respondToMemberRequest(id, "accept")} onDeclineRequest={(id) => respondToMemberRequest(id, "decline")} createMenu={createMenu("header")} />
      {/* `has-dock`: on a phone the dock's ‹ is the way back, so the top Back links step aside (see BackButton). */}
      <div className={cx("flex-1", dockTab && "has-dock pb-[calc(env(safe-area-inset-bottom)+1.5rem)] sm:pb-0")}>{content}</div>
      {challengeDraft && draftOpenable && !onCreator ? (
        <DraftResume
          title={challengeDraft.form.title.trim() || tCreate(`structures.${challengeDraft.form.structure}.name`)}
          aboveDock={Boolean(dockTab) || screen.kind === "challenge"}
          onOpen={() => setScreen("personal" in challengeDraft.target ? { kind: "create-personal-challenge", resume: true } : { kind: "create-challenge", groupId: challengeDraft.target.groupId, resume: true })}
          onDiscard={() => { if (draftUserId) clearChallengeDraft(draftUserId); }}
        />
      ) : null}
      {dockTab ? <BottomDock active={dockTab} notificationCount={(bootstrap.memberRequests ?? []).length} onSelect={(tab) => setScreen(DOCK_ROOTS[tab])} onBack={backTarget && !DOCK_ROOT_KINDS.has(screen.kind) ? goUp : undefined} backLabel={backTarget ? tNav("dockBack", { label: backLabel }) : tc("back")} /> : null}
    </div>
    </CsrfProvider>
  );
}
