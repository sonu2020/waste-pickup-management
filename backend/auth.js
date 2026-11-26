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

export { SESSION_EXPIRY_MS };
