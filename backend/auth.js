// auth.js — Session-based authentication for Clean Calicut backend
// Replaces Firebase Authentication with SQLite-backed sessions.
// Tokens are random strings stored in the sessions table with expiry.
import crypto from "crypto";
import db from "./db.js";

const SESSION_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// Generate a secure random session token
function generateToken() {
  return crypto.randomBytes(32).toString("hex");
}

// Create a session for a user and return the token
export function createSession(userId) {
  const token = generateToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_EXPIRY_MS);
  db.prepare(
    "INSERT INTO sessions (user_id, token, expires_at, created_at) VALUES (?, ?, ?, ?)"
  ).run(userId, token, expiresAt.toISOString(), now.toISOString());
  return token;
}

// Verify a session token and return the user row, or null if invalid/expired
export function verifySession(token) {
  if (!token) return null;
  const row = db.prepare("SELECT * FROM sessions WHERE token = ?").get(token);
  if (!row) return null;
  if (new Date(row.expires_at) < new Date()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  const user = db.prepare(
    "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?"
  ).get(row.user_id);
  if (!user || !user.is_active) return null;
  return { ...user, sessionToken: token };
}

// Delete a session (logout)
export function deleteSession(token) {
  if (!token) return;
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}

// Express middleware: requires a valid session token in Authorization: Bearer <token>
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  const user = verifySession(token);
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  req.user = user;
  next();
}

// Get a default superadmin user ID for local development bypass
function getLocalDevSuperAdminUser() {
  const user = db
    .prepare(
      "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE role = 'superadmin' AND is_active = 1 LIMIT 1",
    )
    .get();
  return user || { id: 1, email: "superadmin@local.dev", name: "Local Super Admin", role: "superadmin", is_active: 1 };
}

// Check if local development bypass should be enabled
function isLocalDevBypassEnabled(req) {
  const isDevelopment = process.env.NODE_ENV === "development";
  const bypassEnabled = process.env.SUPERADMIN_LOCAL_BYPASS === "true";
  const isLoopback = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
  return isDevelopment && bypassEnabled && isLoopback;
}

// Express middleware: conditionally requires auth for superadmin routes
// In local development with SUPERADMIN_LOCAL_BYPASS=true, skips auth for loopback connections
export async function requireAuthOrDevBypass(req, res, next) {
  if (isLocalDevBypassEnabled(req)) {
    const user = getLocalDevSuperAdminUser();
    req.user = { ...user, isLocalDev: true };
    return next();
  }
  return requireAuth(req, res, next);
}

// Get a default collector user for local development bypass
function getLocalDevCollectorUser() {
  const user = db
    .prepare(
      "SELECT u.id, u.email, u.name, u.phone, u.role, u.address, u.district, u.is_active, u.created_at FROM users u JOIN collectors c ON c.email = u.email WHERE u.role = 'collector' AND u.is_active = 1 AND c.is_active = 1 LIMIT 1",
    )
    .get();
  return user || { id: 1, email: "worker@test.com", name: "Test Worker", role: "collector", is_active: 1 };
}

// Check if local development bypass should be enabled for worker routes
function isLocalDevWorkerBypassEnabled(req) {
  const isDevelopment = process.env.NODE_ENV === "development";
  const bypassEnabled = process.env.WORKER_LOCAL_BYPASS === "true";
  const isLoopback = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
  return isDevelopment && bypassEnabled && isLoopback;
}

// Express middleware: conditionally requires auth for worker/collector routes
// In local development with WORKER_LOCAL_BYPASS=true, skips auth for loopback connections
export async function requireWorkerAuthOrDevBypass(req, res, next) {
  if (isLocalDevWorkerBypassEnabled(req)) {
    const user = getLocalDevCollectorUser();
    req.user = { ...user, isLocalDev: true };
    return next();
  }
  return requireAuth(req, res, next);
}

// Express middleware: requires the caller to be a Super Admin
// In local development with SUPERADMIN_LOCAL_BYPASS=true, allows access from loopback without auth
export function requireSuperAdmin(req, res, next) {
  // Local development bypass
  if (isLocalDevBypassEnabled(req)) {
    const user = getLocalDevSuperAdminUser();
    req.user = { ...user, isLocalDev: true };
    return next();
  }

  if (!req.user || req.user.role !== "superadmin") {
    return res.status(403).json({ error: "Super Admin access required" });
  }
  next();
}

export { SESSION_EXPIRY_MS };
