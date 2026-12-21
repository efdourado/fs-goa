import { createHash, createPrivateKey, sign } from "node:crypto";
import type { PoolClient } from "pg";

import { checkAccountPassword, createSession, displayName, normalizeEmail, publicUser, sessionFromRequest, type SessionContext } from "./auth";
import { inTransaction, oneOrNull, withClient } from "./db";
import { ApiError, cookieValue, expectedOrigin } from "./http";
import { deriveCsrfToken, generateOpaqueToken, hashToken, normalizeUsername, serializeSessionCookie } from "./security";

/**
 * Sign in with Google / Apple (OpenID Connect, authorization code flow).
 *
 * One person, one account: a provider identity (provider + its stable `sub`) belongs to exactly one Goa account.
 * The first time an identity shows up:
 * - its verified e-mail matches an account whose e-mail a provider already vouched for → it joins that account;
 * - it matches an account whose e-mail was only typed at sign-up (never verified, there is no mail channel) →
 *   the person must type that account's password once. Joining on the e-mail alone would let anyone who
 *   registered someone else's address with a password of their own walk into that person's Google sign-ins;
 * - nothing matches → a new account, after the person picks a username.
 * Someone already signed in can also connect an identity to their own account from the profile (`startOAuthLink`).
 * No path creates a second account for an e-mail that already has one.
 *
 * The ID token comes straight from the provider's token endpoint over TLS in exchange for our client secret, so
 * (as OpenID Connect allows) its signature is not checked again; issuer, audience, expiry and nonce are.
 */

export type Provider = "google" | "apple";

const FLOW_COOKIE = "__Host-goa_oauth";
const PENDING_COOKIE = "__Host-goa_oauth_pending";
const FLOW_MAX_AGE_SECONDS = 10 * 60;
const PENDING_MAX_AGE_SECONDS = 20 * 60;

interface ProviderConfig {
  clientId: string;
  clientSecret: () => string;
  authorizeUrl: string;
  tokenUrl: string;
  issuers: string[];
  scope: string;
}

function env(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

/** Apple's client secret is a short-lived ES256 JWT signed with the team's private key. */
function appleClientSecret(): string {
  const teamId = env("APPLE_TEAM_ID")!;
  const keyId = env("APPLE_KEY_ID")!;
  const clientId = env("APPLE_CLIENT_ID")!;
  const pem = env("APPLE_PRIVATE_KEY")!.replace(/\\n/gu, "\n");
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1_000);
  const input = `${encode({ alg: "ES256", kid: keyId })}.${encode({ iss: teamId, iat: now, exp: now + 300, aud: "https://appleid.apple.com", sub: clientId })}`;
  const signature = sign("sha256", Buffer.from(input), { key: createPrivateKey(pem), dsaEncoding: "ieee-p1363" });
  return `${input}.${signature.toString("base64url")}`;
}

/** Providers kept in the code but not offered: Apple needs a paid developer account, so it waits. Remove to bring it back. */
const ARCHIVED_PROVIDERS: ReadonlySet<Provider> = new Set(["apple"]);

function providerConfig(provider: Provider): ProviderConfig | null {
  if (ARCHIVED_PROVIDERS.has(provider)) return null;
  if (provider === "google") {
    const clientId = env("GOOGLE_CLIENT_ID");
    const secret = env("GOOGLE_CLIENT_SECRET");
    if (!clientId || !secret) return null;
    return {
      clientId,
      clientSecret: () => secret,
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      issuers: ["https://accounts.google.com", "accounts.google.com"],
      scope: "openid email profile",
    };
  }
  const clientId = env("APPLE_CLIENT_ID");
  if (!clientId || !env("APPLE_TEAM_ID") || !env("APPLE_KEY_ID") || !env("APPLE_PRIVATE_KEY")) return null;
  return {
    clientId,
    clientSecret: appleClientSecret,
    authorizeUrl: "https://appleid.apple.com/auth/authorize",
    tokenUrl: "https://appleid.apple.com/auth/token",
    issuers: ["https://appleid.apple.com"],
    scope: "name email",
  };
}

export function parseProvider(value: string | undefined): Provider | null {
  return value === "google" || value === "apple" ? value : null;
}

/**
 * Which buttons the sign-in screen shows. Outside production an unconfigured provider still shows (so the screen
 * can be worked on), and pressing it explains that the server has no keys for it. Archived ones never show.
 */
export function authProviders(): Record<Provider, boolean> {
  const show = (provider: Provider) =>
    !ARCHIVED_PROVIDERS.has(provider) && (providerConfig(provider) !== null || process.env.NODE_ENV !== "production");
  return { google: show("google"), apple: show("apple") };
}

function redirectUri(request: Request, provider: Provider): string {
  return `${expectedOrigin(request)}/api/auth/oauth/${provider}/callback`;
}

/** Only a same-site path: "/x", never "//host" or "/\host". */
function safeReturn(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\") || value.length > 512) return "/";
  return value;
}

function redirect(location: string, cookies: string[] = []): Response {
  const headers = new Headers([["location", location], ["cache-control", "no-store"], ["referrer-policy", "no-referrer"]]);
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function authErrorRedirect(code: string, cookies: string[] = []): Response {
  return redirect(`/?auth=login&auth_error=${encodeURIComponent(code)}`, cookies);
}

// SameSite=None: Apple answers with a cross-site form POST, which a Lax cookie would not ride along with. The
// state inside it is what ties the answer to this browser.
const flowCookie = (value: string) => `${FLOW_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=${FLOW_MAX_AGE_SECONDS}`;
const clearFlowCookie = () => `${FLOW_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0`;
const pendingCookie = (value: string) => `${PENDING_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${PENDING_MAX_AGE_SECONDS}`;
export const clearPendingCookie = () => `${PENDING_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** Back to the profile after connecting: `oauth=linked`, or why it didn't (`link_error`). */
function linkRedirect(error: string | null, cookies: string[]): Response {
  return redirect(error ? `/voce?link_error=${encodeURIComponent(error)}` : "/voce?oauth=linked", cookies);
}

/** `GET /api/auth/oauth/:provider` — off to the provider's consent screen. */
export function startOAuth(request: Request, provider: Provider): Response {
  const config = providerConfig(provider);
  if (!config) return authErrorRedirect("provider_unavailable");
  const trip = authorization(request, provider, config, safeReturn(new URL(request.url).searchParams.get("return")));
  return redirect(trip.url, [trip.cookie]);
}

/**
 * `POST /api/account/google` — the consent screen's address for someone signed in who wants to connect Google to the
 * account they are in. The flow cookie carries who asked; the callback only links if that person is still signed in.
 */
export function startOAuthLink(request: Request, session: SessionContext): { url: string; cookie: string } {
  const config = providerConfig("google");
  if (!config) throw new ApiError(503, "provider_unavailable", "O login com esse provedor ainda não está configurado neste servidor.");
  return authorization(request, "google", config, "/voce", session.user.id);
}

function authorization(request: Request, provider: Provider, config: ProviderConfig, returnPath: string, linkUserId = ""): { url: string; cookie: string } {
  const state = generateOpaqueToken();
  const nonce = generateOpaqueToken();
  const verifier = generateOpaqueToken();
  const returnTo = Buffer.from(returnPath).toString("base64url");
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri(request, provider));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", config.scope);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  if (provider === "google") {
    url.searchParams.set("code_challenge", createHash("sha256").update(verifier).digest("base64url"));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("prompt", "select_account");
  } else {
    url.searchParams.set("response_mode", "form_post");
  }
  return { url: url.toString(), cookie: flowCookie([provider, state, nonce, verifier, returnTo, linkUserId].join(".")) };
}

interface VerifiedIdentity {
  provider: Provider;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

function decodeIdToken(token: string): Record<string, unknown> {
  const payload = token.split(".")[1];
  if (!payload) throw new Error("id_token without a payload");
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
}

async function exchangeCode(
  request: Request,
  provider: Provider,
  config: ProviderConfig,
  code: string,
  nonce: string,
  verifier: string,
): Promise<VerifiedIdentity> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(request, provider),
    client_id: config.clientId,
    client_secret: config.clientSecret(),
  });
  if (provider === "google") body.set("code_verifier", verifier);
  const response = await fetch(config.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`token endpoint answered ${response.status}`);
  const tokens = (await response.json()) as { id_token?: unknown };
  if (typeof tokens.id_token !== "string") throw new Error("token endpoint sent no id_token");
  const claims = decodeIdToken(tokens.id_token);

  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (typeof claims.iss !== "string" || !config.issuers.includes(claims.iss)) throw new Error("id_token issuer mismatch");
  if (!audience.includes(config.clientId)) throw new Error("id_token audience mismatch");
  if (typeof claims.exp !== "number" || claims.exp * 1_000 < Date.now() - 60_000) throw new Error("id_token expired");
  if (claims.nonce !== nonce) throw new Error("id_token nonce mismatch");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 255) throw new Error("id_token without a subject");

  const email = typeof claims.email === "string" ? claims.email : null;
  const emailVerified = claims.email_verified === true || claims.email_verified === "true";
  const name = typeof claims.name === "string" ? claims.name : null;
  return { provider, subject: claims.sub, email, emailVerified, name };
}

/** Apple sends the person's name only once, on the very first sign-in, as a `user` form field. */
function appleName(raw: FormDataEntryValue | null): string | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as { name?: { firstName?: unknown; lastName?: unknown } };
    const parts = [parsed.name?.firstName, parsed.name?.lastName].filter((part): part is string => typeof part === "string" && part.trim() !== "");
    return parts.length ? parts.join(" ").trim() : null;
  } catch {
    return null;
  }
}

interface AccountRow {
  id: string;
  display_name: string;
  username: string;
  username_normalized: string;
  email: string | null;
  password_hash: string | null;
  platform_admin: boolean;
  deactivated_at: Date | null;
  disabled_at: Date | null;
  email_verified_at: Date | null;
}

const ACCOUNT_COLUMNS = `u.id, u.display_name, u.username, u.username_normalized, u.email, u.password_hash, u.platform_admin,
  u.deactivated_at, u.disabled_at, u.email_verified_at`;

async function signIn(client: PoolClient, userId: string): Promise<string> {
  const session = await createSession(client, userId);
  return serializeSessionCookie(session.rawToken);
}

async function addIdentity(client: PoolClient, userId: string, identity: VerifiedIdentity): Promise<void> {
  await client.query(
    `INSERT INTO user_identities (id, user_id, provider, subject, email, created_at, last_used_at)
     VALUES ($1, $2, $3, $4, $5, now(), now())`,
    [crypto.randomUUID(), userId, identity.provider, identity.subject, identity.email],
  );
}

type Resolution =
  | { kind: "signed-in"; cookie: string }
  | { kind: "pending"; cookie: string }
  | { kind: "error"; code: string };

async function resolveIdentity(identity: VerifiedIdentity): Promise<Resolution> {
  return inTransaction(async (client) => {
    await client.query("DELETE FROM oauth_pending WHERE expires_at < now()");
    const linked = await oneOrNull<AccountRow>(
      client,
      `SELECT ${ACCOUNT_COLUMNS} FROM user_identities i JOIN users u ON u.id = i.user_id
        WHERE i.provider = $1 AND i.subject = $2`,
      [identity.provider, identity.subject],
    );
    if (linked) {
      if (linked.disabled_at) return { kind: "error", code: "account_disabled" };
      await client.query("UPDATE user_identities SET last_used_at = now() WHERE provider = $1 AND subject = $2", [identity.provider, identity.subject]);
      return { kind: "signed-in", cookie: await signIn(client, linked.id) };
    }

    const email = identity.emailVerified ? normalizeEmail(identity.email) : { email: null, normalized: null };
    let linkUserId: string | null = null;
    if (email.normalized) {
      const holder = await oneOrNull<AccountRow>(
        client,
        `SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.email_normalized = $1 FOR UPDATE`,
        [email.normalized],
      );
      if (holder?.disabled_at) return { kind: "error", code: "account_disabled" };
      if (holder) {
        const already = await oneOrNull<{ id: string }>(client, "SELECT id FROM user_identities WHERE user_id = $1 AND provider = $2", [holder.id, identity.provider]);
        // That account is already joined to a different account of this provider: it can't hold two.
        if (already) return { kind: "error", code: "email_linked_elsewhere" };
        if (holder.email_verified_at) {
          await addIdentity(client, holder.id, identity);
          return { kind: "signed-in", cookie: await signIn(client, holder.id) };
        }
        linkUserId = holder.id;
      }
    }

    const raw = generateOpaqueToken();
    await client.query(
      `INSERT INTO oauth_pending (token_hash, provider, subject, email, email_verified, name, link_user_id, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now(), now() + make_interval(secs => $8))`,
      [await hashToken(raw), identity.provider, identity.subject, email.email, email.email !== null, identity.name?.slice(0, 80) ?? null, linkUserId, PENDING_MAX_AGE_SECONDS],
    );
    return { kind: "pending", cookie: pendingCookie(raw) };
  });
}

/** Connects the identity to the signed-in account; null when done, or why it can't be. */
async function linkIdentity(userId: string, identity: VerifiedIdentity): Promise<string | null> {
  return inTransaction(async (client) => {
    const account = await oneOrNull<{ email_normalized: string | null }>(client, "SELECT email_normalized FROM users WHERE id = $1 AND disabled_at IS NULL FOR UPDATE", [userId]);
    if (!account) return "expired";
    const known = await client.query<{ user_id: string; subject: string }>(
      "SELECT user_id, subject FROM user_identities WHERE provider = $1 AND (subject = $2 OR user_id = $3)",
      [identity.provider, identity.subject, userId],
    );
    if (known.rows.some((row) => row.user_id !== userId)) return "identity_taken";
    if (known.rows.some((row) => row.subject !== identity.subject)) return "already_linked";
    if (!known.rows.length) await addIdentity(client, userId, identity);

    const email = identity.emailVerified ? normalizeEmail(identity.email) : { email: null, normalized: null };
    if (email.normalized && account.email_normalized === email.normalized) {
      await client.query("UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1", [userId]);
    } else if (email.normalized && account.email_normalized === null) {
      // No e-mail yet: the provider's fills it in, unless another account already has it.
      await client.query(
        `UPDATE users SET email = $2, email_normalized = $3, email_verified_at = now(), updated_at = now()
          WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM users other WHERE other.email_normalized = $3)`,
        [userId, email.email, email.normalized],
      );
    }
    return null;
  }).catch((error: unknown) => {
    // Two trips finishing at once: the index decides, and the loser is told.
    const violation = error as { code?: string; constraint?: string };
    if (violation.code === "23505") return violation.constraint?.startsWith("user_identities") ? "identity_taken" : "oauth_failed";
    throw error;
  });
}

/** `GET|POST /api/auth/oauth/:provider/callback` — the provider sends the person back here. */
export async function finishOAuth(request: Request, provider: Provider): Promise<Response> {
  const cookies = [clearFlowCookie()];
  const params = request.method === "POST"
    ? await request.formData().catch(() => new FormData())
    : new URL(request.url).searchParams;
  const flow = cookieValue(request, FLOW_COOKIE)?.split(".") ?? [];
  const [flowProvider, state, nonce, verifier, returnRaw, linkUserId] = flow;
  const fail = (error: string) => linkUserId ? linkRedirect(error, cookies) : authErrorRedirect(error, cookies);
  const returnTo = safeReturn(returnRaw ? Buffer.from(returnRaw, "base64url").toString("utf8") : "/");

  if (params.get("error")) return fail(params.get("error") === "access_denied" || params.get("error") === "user_cancelled_authorize" ? "cancelled" : "oauth_failed");
  const config = providerConfig(provider);
  if (!config) return fail("provider_unavailable");
  const code = params.get("code");
  if (flowProvider !== provider || !state || params.get("state") !== state || typeof code !== "string" || !code) {
    return fail("expired");
  }

  let identity: VerifiedIdentity;
  try {
    identity = await exchangeCode(request, provider, config, code, nonce, verifier);
    if (provider === "apple") identity.name = appleName(params.get("user"));
  } catch (error) {
    console.error("auth.oauth.exchange", { provider, message: error instanceof Error ? error.message : String(error) });
    return fail("oauth_failed");
  }

  if (linkUserId) {
    const session = await sessionFromRequest(request);
    if (session?.user.id !== linkUserId || session.user.deactivated) return fail("expired");
    return linkRedirect(await linkIdentity(linkUserId, identity), cookies);
  }

  const outcome = await resolveIdentity(identity);
  if (outcome.kind === "error") return authErrorRedirect(outcome.code, cookies);
  if (outcome.kind === "signed-in") return redirect(returnTo, [...cookies, outcome.cookie, clearPendingCookie()]);
  return redirect(`/?oauth=finish${returnTo !== "/" ? `&return=${encodeURIComponent(returnTo)}` : ""}`, [...cookies, outcome.cookie]);
}

interface PendingRow {
  token_hash: string;
  provider: Provider;
  subject: string;
  email: string | null;
  email_verified: boolean;
  name: string | null;
  link_user_id: string | null;
}

async function pendingFromRequest(client: PoolClient, request: Request, lock = false): Promise<PendingRow | null> {
  const raw = cookieValue(request, PENDING_COOKIE);
  if (!raw) return null;
  let tokenHash: string;
  try {
    tokenHash = await hashToken(raw);
  } catch {
    return null;
  }
  return oneOrNull<PendingRow>(
    client,
    `SELECT token_hash, provider, subject, email, email_verified, name, link_user_id
       FROM oauth_pending WHERE token_hash = $1 AND expires_at > now()${lock ? " FOR UPDATE" : ""}`,
    [tokenHash],
  );
}

/** A username to offer: from the e-mail or the name, made to fit the username rules and not taken yet. */
async function suggestUsername(client: PoolClient, email: string | null, name: string | null): Promise<string> {
  const source = (email?.split("@")[0] || name || "goa").normalize("NFKD").replace(/[̀-ͯ]/gu, "").toLowerCase();
  let base = source.replace(/\s+/gu, ".").replace(/[^a-z0-9._-]/gu, "").replace(/^[^a-z0-9]+/u, "").slice(0, 24);
  if (base.length < 3) base = `${base}goa`.slice(0, 24).padEnd(3, "0");
  const taken = await client.query<{ username_normalized: string }>(
    "SELECT username_normalized FROM users WHERE username_normalized LIKE $1",
    [`${base.replace(/[\\%_]/gu, "\\$&")}%`],
  );
  const used = new Set(taken.rows.map((row) => row.username_normalized));
  if (!used.has(base)) return base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    if (!used.has(`${base}${suffix}`)) return `${base}${suffix}`;
  }
  return `${base}${Math.floor(Math.random() * 1e6)}`;
}

/** `GET /api/auth/oauth/pending` — what the finishing screen needs to ask. */
export async function oauthPendingInfo(request: Request): Promise<Record<string, unknown>> {
  return withClient(async (client) => {
    const pending = await pendingFromRequest(client, request);
    if (!pending) throw new ApiError(404, "oauth_expired", "Esse acesso expirou. Entre de novo.");
    if (pending.link_user_id) {
      const holder = await oneOrNull<{ username: string; display_name: string }>(client, "SELECT username, display_name FROM users WHERE id = $1", [pending.link_user_id]);
      if (!holder) throw new ApiError(404, "oauth_expired", "Esse acesso expirou. Entre de novo.");
      return { kind: "link", provider: pending.provider, email: pending.email, username: holder.username, name: holder.display_name };
    }
    return {
      kind: "signup",
      provider: pending.provider,
      email: pending.email,
      name: pending.name ?? "",
      suggestedUsername: await suggestUsername(client, pending.email, pending.name),
    };
  });
}

/**
 * `POST /api/auth/oauth/complete` — the person's step: `{ password }` to join the existing account, or
 * `{ name, username }` to create theirs. Signs them in either way.
 */
export async function completeOAuth(request: Request, body: Record<string, unknown>, ip: string | null): Promise<{
  user: ReturnType<typeof publicUser>;
  csrfToken: string;
  cookies: string[];
}> {
  const outcome = await inTransaction(async (client) => {
    const pending = await pendingFromRequest(client, request, true);
    if (!pending) throw new ApiError(404, "oauth_expired", "Esse acesso expirou. Entre de novo.");
    const identity: VerifiedIdentity = { provider: pending.provider, subject: pending.subject, email: pending.email, emailVerified: pending.email_verified, name: pending.name };

    let userId: string;
    if (pending.link_user_id) {
      const holder = await oneOrNull<AccountRow>(client, `SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.id = $1 FOR UPDATE`, [pending.link_user_id]);
      if (!holder || holder.disabled_at) throw new ApiError(403, "account_disabled", "Essa conta está bloqueada.");
      // Returned, not thrown, so the failure count survives the transaction.
      if (!(await checkAccountPassword(client, holder, body.password, ip))) return null;
      userId = holder.id;
      await addIdentity(client, userId, identity);
      // The provider has now vouched for the e-mail the person typed at sign-up.
      await client.query(
        "UPDATE users SET email_verified_at = now(), updated_at = now() WHERE id = $1 AND email_normalized = $2",
        [userId, normalizeEmail(pending.email).normalized],
      );
    } else {
      let usernameNormalized: string;
      try {
        usernameNormalized = normalizeUsername(body.username);
      } catch {
        throw new ApiError(400, "invalid_username", "Use de 3 a 32 letras minúsculas, números, ponto, hífen ou sublinhado.");
      }
      const name = displayName(body.name);
      const email = normalizeEmail(pending.email);
      userId = crypto.randomUUID();
      await client.query(
        `INSERT INTO users
          (id, display_name, username, username_normalized, email, email_normalized, email_verified_at, password_hash,
           password_changed_at, created_at, updated_at)
         VALUES ($1, $2, $3, $3, $4, $5, CASE WHEN $6 THEN now() END, NULL, now(), now(), now())`,
        [userId, name, usernameNormalized, email.email, email.normalized, pending.email_verified && email.email !== null],
      );
      await addIdentity(client, userId, identity);
    }
    await client.query("DELETE FROM oauth_pending WHERE token_hash = $1", [pending.token_hash]);
    const session = await createSession(client, userId);
    const account = await oneOrNull<AccountRow>(client, `SELECT ${ACCOUNT_COLUMNS} FROM users u WHERE u.id = $1`, [userId]);
    return {
      user: publicUser(account!),
      csrfToken: await deriveCsrfToken(session.rawToken),
      cookies: [serializeSessionCookie(session.rawToken), clearPendingCookie()],
    };
  }).catch((error: unknown) => {
    const violation = error as { code?: string; constraint?: string };
    if (violation.code === "23505") {
      if (violation.constraint === "users_email_normalized_uidx") throw new ApiError(409, "email_taken", "Esse e-mail já está em uso.");
      if (violation.constraint?.startsWith("user_identities")) throw new ApiError(409, "identity_taken", "Essa conta já está ligada a outro perfil do Goa.");
      throw new ApiError(409, "username_taken", "Esse nome de usuário já está em uso.");
    }
    throw error;
  });
  if (!outcome) throw new ApiError(403, "invalid_current_password", "Senha incorreta.");
  return outcome;
}

/** `POST /api/auth/oauth/cancel` — drops the half-finished provider sign-in. */
export async function cancelOAuth(request: Request): Promise<string> {
  await withClient(async (client) => {
    const pending = await pendingFromRequest(client, request);
    if (pending) await client.query("DELETE FROM oauth_pending WHERE token_hash = $1", [pending.token_hash]);
  });
  return clearPendingCookie();
}
