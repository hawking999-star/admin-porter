import {
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createClient } from "@supabase/supabase-js";

type PrepareBody = {
  action: "prepare";
  item_id?: string;
  playlist_id?: string;
  filename?: string;
  mime?: string;
  size_bytes?: number;
  rights_statement?: string;
};

type CompleteBody = {
  action: "complete";
  session_id?: string;
};

type RecoverPendingBody = {
  action: "recover_pending";
};

type RemediationPrepareBody = {
  action: "remediation_prepare";
  queue_id?: string;
  sha256?: string;
  extension?: string;
  mime?: string;
  size_bytes?: number;
};

type RemediationCompleteBody = {
  action: "remediation_complete";
  queue_id?: string;
  object_key?: string;
  sha256?: string;
  mime?: string;
  size_bytes?: number;
  audio_profile?: Record<string, unknown>;
};

type RemediationCleanupBody = {
  action: "remediation_cleanup";
  deletion_id?: string;
};

type UploadTarget = {
  item_id?: string;
  playlist_id?: string;
  filename?: string;
  mime?: string;
  size_bytes?: number;
  rights_statement?: string;
};

type UploadSession = {
  session_id: string;
  staging_object_key: string;
  declared_mime: string;
  declared_size_bytes: number;
  expires_at: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
const R2_DEFAULT_CAP_BYTES = 9_500_000_000;

function requiredEnv(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`MISSING_ENV_${name}`);
  return value;
}

function serviceKey() {
  const direct = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY");
  if (direct) return direct;
  const encoded = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (!encoded) throw new Error("MISSING_ENV_SUPABASE_SERVICE_ROLE_KEY");
  const parsed = JSON.parse(encoded) as Record<string, string | undefined>;
  const key = parsed.default ?? Object.values(parsed).find(Boolean);
  if (!key) throw new Error("MISSING_ENV_SUPABASE_SERVICE_ROLE_KEY");
  return key;
}

function allowedOrigins() {
  const defaults = [
    "http://localhost:5173",
    "https://admin-porter-music.vercel.app",
    "https://admin-porter-music-kaua-s-projects13.vercel.app",
    "https://admin-porter-music-git-main-kaua-s-projects13.vercel.app",
  ].join(",");
  return new Set(
    (Deno.env.get("ADMIN_ALLOWED_ORIGINS") ?? defaults)
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

function corsHeaders(origin: string | null) {
  const allowed = origin && allowedOrigins().has(origin) ? origin : "";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

function response(origin: string | null, body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: {
      ...corsHeaders(origin),
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function publicError(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  const known = [
    "music_upload_item_not_found",
    "music_upload_playlist_not_found",
    "music_upload_request_not_approved",
    "music_upload_size_invalid",
    "music_upload_mime_invalid",
    "music_upload_extension_invalid",
    "music_upload_rights_required",
    "music_upload_session_not_found",
    "music_upload_session_already_used",
    "music_upload_session_expired",
    "music_upload_size_mismatch",
    "audio_remediation_not_found",
    "audio_remediation_hash_invalid",
    "audio_remediation_format_invalid",
    "audio_remediation_size_invalid",
    "audio_remediation_key_invalid",
    "audio_remediation_profile_invalid",
    "audio_remediation_not_processing",
    "audio_remediation_track_unavailable",
    "R2_STORAGE_CAPACITY_LIMIT",
    "PRINCIPAL_TRACK_LIMIT_REACHED",
    "fora_do_escopo_da_unidade",
    "permissao_insuficiente",
    "acesso_negado",
  ].find((code) => raw.includes(code));
  return known ?? "music_upload_unavailable";
}

function publicDiagnostic(error: unknown) {
  const name = error instanceof Error ? error.name : "Error";
  const message = error instanceof Error ? error.message : String(error ?? "");
  return `${name}: ${message}`.replace(/[\r\n]+/g, " ").slice(0, 500);
}

function databaseError(error: { message?: string; code?: string } | null, fallback: string) {
  if (!error) return new Error(fallback);
  return new Error(error.message?.trim() || error.code?.trim() || fallback);
}

function statusForCode(code: string) {
  if (code === "acesso_negado") return 401;
  if (code === "fora_do_escopo_da_unidade" || code === "permissao_insuficiente") return 403;
  if (code.includes("not_found")) return 404;
  if (code.includes("already_used")) return 409;
  if (code.includes("expired")) return 410;
  if (code === "R2_STORAGE_CAPACITY_LIMIT") return 507;
  if (code === "music_upload_unavailable") return 503;
  return 400;
}

function authHeader(req: Request) {
  const value = req.headers.get("Authorization")?.trim() ?? "";
  if (!/^Bearer\s+\S+$/i.test(value)) throw new Error("acesso_negado");
  return value;
}

function r2Client() {
  let accessKeyId = requiredEnv("R2_ACCESS_KEY_ID");
  let secretAccessKey = requiredEnv("R2_SECRET_ACCESS_KEY");
  // The original project was provisioned once with both values inverted.
  // R2 access IDs are 32 chars and secret keys are 64 chars. Normalize only
  // that unambiguous legacy shape; correctly configured secrets are untouched.
  if (accessKeyId.length === 64 && secretAccessKey.length === 32) {
    [accessKeyId, secretAccessKey] = [secretAccessKey, accessKeyId];
  }
  if (accessKeyId.length !== 32 || secretAccessKey.length !== 64) {
    throw new Error(
      `R2_CREDENTIAL_SHAPE_INVALID access_length=${accessKeyId.length} secret_length=${secretAccessKey.length}`,
    );
  }
  return new S3Client({
    region: "auto",
    endpoint: `https://${requiredEnv("R2_ACCOUNT_ID")}.r2.cloudflarestorage.com`,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

function r2MaxBucketBytes() {
  const raw = Deno.env.get("R2_MAX_BUCKET_BYTES")?.trim() ?? String(R2_DEFAULT_CAP_BYTES);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error("R2_MAX_BUCKET_BYTES_INVALID");
  // Zero desativa o teto operacional. Valores positivos são deliberadamente
  // configuráveis porque a capacidade/contratação do bucket pode mudar sem
  // exigir uma nova versão da Edge Function.
  return value;
}

async function r2BucketSizeBytes(client = r2Client()) {
  let total = 0;
  let continuationToken: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({
      Bucket: requiredEnv("R2_BUCKET"),
      ContinuationToken: continuationToken,
    }));
    total += (page.Contents ?? []).reduce((sum, item) => sum + Number(item.Size ?? 0), 0);
    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);
  return total;
}

async function assertR2Capacity(additionalBytes: number) {
  const limit = r2MaxBucketBytes();
  if (limit <= 0) return;
  const current = await r2BucketSizeBytes();
  if (current + Math.max(0, additionalBytes) > limit) {
    throw new Error("R2_STORAGE_CAPACITY_LIMIT");
  }
}

async function authenticatedClient(req: Request) {
  const authorization = authHeader(req);
  const url = requiredEnv("SUPABASE_URL");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!publishableKey) throw new Error("MISSING_ENV_SUPABASE_ANON_KEY");
  const client = createClient(url, publishableKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(authorization.replace(/^Bearer\s+/i, ""));
  if (error || !data.user) throw new Error("acesso_negado");
  return client;
}

async function createUploadSession(req: Request, body: UploadTarget) {
  const itemId = body.item_id && UUID_PATTERN.test(body.item_id) ? body.item_id : null;
  const playlistId = body.playlist_id && UUID_PATTERN.test(body.playlist_id) ? body.playlist_id : null;
  if ((itemId ? 1 : 0) + (playlistId ? 1 : 0) !== 1) {
    throw new Error(itemId ? "music_upload_playlist_not_found" : "music_upload_item_not_found");
  }
  const filename = body.filename?.trim() ?? "";
  const mime = body.mime?.trim().toLowerCase() ?? "";
  const sizeBytes = Number(body.size_bytes);
  const rightsStatement = body.rights_statement?.trim() ?? "";
  if (!filename || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_UPLOAD_BYTES) {
    throw new Error("music_upload_size_invalid");
  }
  const client = await authenticatedClient(req);
  await assertR2Capacity(sizeBytes);
  const rpcName = itemId ? "admin_prepare_music_upload" : "admin_prepare_library_music_upload";
  const target = itemId ? { p_item_id: itemId } : { p_playlist_id: playlistId };
  const { data, error } = await client.rpc(rpcName, {
    ...target,
    p_filename: filename,
    p_mime: mime,
    p_size_bytes: sizeBytes,
    p_rights_statement: rightsStatement,
  });
  if (error) throw error;
  return data as UploadSession;
}

async function requireServiceAuthorization(req: Request) {
  const token = authHeader(req).replace(/^Bearer\s+/i, "");
  const publishableKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!publishableKey) throw new Error("MISSING_ENV_SUPABASE_ANON_KEY");
  const verifier = createClient(requiredEnv("SUPABASE_URL"), publishableKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // This table grants access only to service_role. The database verifies the
  // JWT before RLS/grants are evaluated, so a forged role claim is rejected.
  const { error } = await verifier.from("audio_remediation_queue").select("id").limit(1);
  if (error) throw new Error("acesso_negado");
}

function serviceClient() {
  return createClient(requiredEnv("SUPABASE_URL"), serviceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function prepare(req: Request, body: PrepareBody, origin: string | null) {
  const session = await createUploadSession(req, body);
  const uploadUrl = await getSignedUrl(
    r2Client(),
    new PutObjectCommand({
      Bucket: requiredEnv("R2_BUCKET"),
      Key: session.staging_object_key,
      ContentType: session.declared_mime,
    }),
    { expiresIn: 600 },
  );
  return response(origin, {
    session_id: session.session_id,
    upload_url: uploadUrl,
    expires_at: session.expires_at,
    required_headers: { "Content-Type": session.declared_mime },
  });
}

async function queueCompletedUpload(req: Request, sessionId: string) {
  if (!UUID_PATTERN.test(sessionId)) throw new Error("music_upload_session_not_found");
  const client = await authenticatedClient(req);
  const { data, error } = await client.rpc("admin_confirm_music_upload_session", {
    p_session_id: sessionId,
  });
  if (error) throw error;
  const session = data as UploadSession;
  const head = await r2Client().send(new HeadObjectCommand({
    Bucket: requiredEnv("R2_BUCKET"),
    Key: session.staging_object_key,
  }));
  const actualSize = Number(head.ContentLength ?? -1);
  if (actualSize !== Number(session.declared_size_bytes)) throw new Error("music_upload_size_mismatch");
  if ((head.ContentType ?? "").toLowerCase() !== session.declared_mime.toLowerCase()) {
    throw new Error("music_upload_mime_invalid");
  }
  const service = createClient(requiredEnv("SUPABASE_URL"), serviceKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: queued, error: queueError } = await service.rpc("worker_complete_music_upload_session", {
    p_session_id: sessionId,
    p_verified_size_bytes: actualSize,
    p_etag: head.ETag ?? null,
  });
  if (queueError) throw queueError;
  return queued;
}

async function complete(req: Request, body: CompleteBody, origin: string | null) {
  if (!body.session_id) throw new Error("music_upload_session_not_found");
  const queued = await queueCompletedUpload(req, body.session_id);
  return response(origin, { ...queued, status: "queued" }, 202);
}

async function recoverPending(req: Request, origin: string | null) {
  await requireServiceAuthorization(req);
  return response(origin, { status: "worker_required" }, 202);
}

const REMEDIATION_FORMATS: Record<string, string> = {
  opus: "audio/ogg",
};

async function remediationPrepare(req: Request, body: RemediationPrepareBody, origin: string | null) {
  await requireServiceAuthorization(req);
  const queueId = body.queue_id?.trim() ?? "";
  const sha256 = body.sha256?.trim().toLowerCase() ?? "";
  const extension = body.extension?.trim().toLowerCase() ?? "";
  const mime = body.mime?.trim().toLowerCase() ?? "";
  const sizeBytes = Number(body.size_bytes);
  if (!UUID_PATTERN.test(queueId)) throw new Error("audio_remediation_not_found");
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error("audio_remediation_hash_invalid");
  if (REMEDIATION_FORMATS[extension] !== mime) throw new Error("audio_remediation_format_invalid");
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_UPLOAD_BYTES) {
    throw new Error("audio_remediation_size_invalid");
  }
  await assertR2Capacity(sizeBytes);
  const service = serviceClient();
  const { data: claim, error } = await service.rpc("worker_claim_audio_remediation", { p_queue_id: queueId });
  if (error) throw databaseError(error, "audio_remediation_not_found");
  if (claim?.already_completed) return response(origin, { status: "already_completed", ...claim }, 200);
  const objectKey = `tracks/audio-v2/${claim.track_id}/${sha256}.${extension}`;
  const uploadUrl = await getSignedUrl(r2Client(), new PutObjectCommand({
    Bucket: requiredEnv("R2_BUCKET"), Key: objectKey, ContentType: mime,
    Metadata: {
      "processing-version": "audio-v2",
      "processing-revision": "3",
      "content-sha256": sha256,
    },
  }), { expiresIn: 900 });
  return response(origin, {
    status: "prepared", queue_id: queueId, track_id: claim.track_id,
    object_key: objectKey, upload_url: uploadUrl,
    required_headers: { "Content-Type": mime }, expires_in: 900,
  });
}

async function remediationComplete(req: Request, body: RemediationCompleteBody, origin: string | null) {
  await requireServiceAuthorization(req);
  const queueId = body.queue_id?.trim() ?? "";
  const objectKey = body.object_key?.trim() ?? "";
  const sha256 = body.sha256?.trim().toLowerCase() ?? "";
  const mime = body.mime?.trim().toLowerCase() ?? "";
  const sizeBytes = Number(body.size_bytes);
  if (!UUID_PATTERN.test(queueId) || !/^tracks\/audio-v2\/[0-9a-f-]{36}\/[0-9a-f]{64}\.opus$/.test(objectKey)) {
    throw new Error("audio_remediation_key_invalid");
  }
  if (!/^[0-9a-f]{64}$/.test(sha256) || !objectKey.includes(`/${sha256}.`)) {
    throw new Error("audio_remediation_hash_invalid");
  }
  const head = await r2Client().send(new HeadObjectCommand({ Bucket: requiredEnv("R2_BUCKET"), Key: objectKey }));
  if (Number(head.ContentLength ?? -1) !== sizeBytes) throw new Error("audio_remediation_size_invalid");
  if ((head.ContentType ?? "").toLowerCase() !== mime) throw new Error("audio_remediation_format_invalid");
  const publicUrl = `${requiredEnv("R2_PUBLIC_BASE_URL").replace(/\/$/, "")}/${objectKey}`;
  const service = serviceClient();
  const { data, error } = await service.rpc("worker_complete_audio_remediation", {
    p_queue_id: queueId,
    p_new_storage_object_key: objectKey,
    p_public_url: publicUrl,
    p_content_sha256: sha256,
    p_mime_type: mime,
    p_size_bytes: sizeBytes,
    p_audio_profile: body.audio_profile ?? {},
  });
  if (error) throw databaseError(error, "audio_remediation_profile_invalid");
  return response(origin, { status: "completed", ...data }, 200);
}

async function remediationCleanup(req: Request, body: RemediationCleanupBody, origin: string | null) {
  await requireServiceAuthorization(req);
  const deletionId = body.deletion_id?.trim() ?? "";
  if (!UUID_PATTERN.test(deletionId)) throw new Error("audio_remediation_deletion_not_found");
  const service = serviceClient();
  const { data: rows, error } = await service.from("audio_replaced_object_deletions")
    .select("id,storage_object_key,status,attempts").eq("id", deletionId).limit(1);
  if (error || !rows?.length) {
    throw error ? databaseError(error, "audio_remediation_deletion_not_found") :
      new Error("audio_remediation_deletion_not_found");
  }
  const item = rows[0];
  if (item.status === "deleted" || item.status === "cancelled") {
    return response(origin, { status: item.status, idempotent: true }, 200);
  }
  const { count, error: referenceError } = await service.from("tracks")
    .select("id", { count: "exact", head: true }).eq("storage_object_key", item.storage_object_key);
  if (referenceError) throw referenceError;
  if ((count ?? 0) > 0) {
    await service.from("audio_replaced_object_deletions").update({
      status: "cancelled", last_error: "OBJECT_STILL_REFERENCED", updated_at: new Date().toISOString(),
    }).eq("id", deletionId);
    return response(origin, { status: "cancelled", reason: "OBJECT_STILL_REFERENCED" }, 409);
  }
  await service.from("audio_replaced_object_deletions").update({
    status: "deleting", attempts: Number(item.attempts ?? 0) + 1, updated_at: new Date().toISOString(),
  }).eq("id", deletionId);
  try {
    await r2Client().send(new DeleteObjectCommand({
      Bucket: requiredEnv("R2_BUCKET"), Key: String(item.storage_object_key),
    }));
    await service.from("audio_replaced_object_deletions").update({
      status: "deleted", last_error: null, updated_at: new Date().toISOString(),
    }).eq("id", deletionId);
    return response(origin, { status: "deleted", idempotent: false }, 200);
  } catch (cleanupError) {
    await service.from("audio_replaced_object_deletions").update({
      status: "error", last_error: publicDiagnostic(cleanupError),
      next_attempt_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(), updated_at: new Date().toISOString(),
    }).eq("id", deletionId);
    throw cleanupError;
  }
}

async function directUpload(req: Request, form: FormData, origin: string | null) {
  const file = form.get("file");
  if (!(file instanceof File)) throw new Error("music_upload_size_invalid");
  const target: UploadTarget = {
    item_id: String(form.get("item_id") ?? "") || undefined,
    playlist_id: String(form.get("playlist_id") ?? "") || undefined,
    filename: file.name,
    mime: String(form.get("mime") ?? file.type),
    size_bytes: file.size,
    rights_statement: String(form.get("rights_statement") ?? ""),
  };
  const session = await createUploadSession(req, target);
  const bytes = await file.arrayBuffer();
  try {
    await r2Client().send(new PutObjectCommand({
      Bucket: requiredEnv("R2_BUCKET"),
      Key: session.staging_object_key,
      Body: new Uint8Array(bytes),
      ContentType: session.declared_mime,
      ContentLength: session.declared_size_bytes,
    }));
  } catch (error) {
    // Audio v2 must be inspected by ffprobe/FFmpeg in the Railway worker. A
    // storage fallback cannot prove codec, duration, loudness or true peak.
    throw error;
  }
  const queued = await queueCompletedUpload(req, session.session_id);
  return response(origin, { ...queued, status: "queued" }, 202);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (origin && !allowedOrigins().has(origin)) return response(origin, { error: "origin_not_allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
  if (req.method !== "POST") return response(origin, { error: "method_not_allowed" }, 405);

  try {
    if ((req.headers.get("content-type") ?? "").toLowerCase().includes("multipart/form-data")) {
      const form = await req.formData();
      if (form.get("action") === "direct_upload") return await directUpload(req, form, origin);
      return response(origin, { error: "invalid_action" }, 400);
    }
    const body = await req.json() as PrepareBody | CompleteBody | RecoverPendingBody |
      RemediationPrepareBody | RemediationCompleteBody | RemediationCleanupBody;
    if (body.action === "prepare") return await prepare(req, body, origin);
    if (body.action === "complete") return await complete(req, body, origin);
    if (body.action === "recover_pending") return await recoverPending(req, origin);
    if (body.action === "remediation_prepare") return await remediationPrepare(req, body, origin);
    if (body.action === "remediation_complete") return await remediationComplete(req, body, origin);
    if (body.action === "remediation_cleanup") return await remediationCleanup(req, body, origin);
    return response(origin, { error: "invalid_action" }, 400);
  } catch (error) {
    const code = publicError(error);
    console.error("music-upload", code);
    return response(origin, { error: code, diagnostic: publicDiagnostic(error) }, statusForCode(code));
  }
});
