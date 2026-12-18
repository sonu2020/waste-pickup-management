// server.js — Clean Calicut backend (Express + SQLite)
// Firebase Authentication removed; all auth is session-based via SQLite.
import "dotenv/config";
import crypto from "crypto";
import express from "express";
import cors from "cors";
import nodemailer from "nodemailer";
import db from "./db.js";
import { requireAuth, requireAuthOrDevBypass, requireWorkerAuthOrDevBypass, createSession, deleteSession, requireSuperAdmin, revokeUserSessions, startSessionCleanup } from "./auth.js";

const app = express();
app.set("trust proxy", true);
app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
app.use(express.json());

const PORT = process.env.PORT || 3000;

// ---------- Email sender ----------
// Transport selection:
//   EMAIL_TRANSPORT=maildev  -> local MailDev SMTP (127.0.0.1:1025), no auth
//   EMAIL_TRANSPORT=gmail    -> real Gmail SMTP (EMAIL_USER/EMAIL_PASSWORD)
// Default: maildev if MAILDEV_SMTP_HOST is set, otherwise Gmail.
const useMaildev =
  String(process.env.EMAIL_TRANSPORT || "").toLowerCase() === "maildev" ||
  (!!process.env.MAILDEV_SMTP_HOST &&
    String(process.env.EMAIL_TRANSPORT || "").toLowerCase() !== "gmail");

const transporter = nodemailer.createTransport(
  useMaildev
    ? {
        host: process.env.MAILDEV_SMTP_HOST || "127.0.0.1",
        port: parseInt(process.env.MAILDEV_SMTP_PORT) || 1025,
        secure: false,
      }
    : {
        host: process.env.EMAIL_HOST || "smtp.gmail.com",
        port: parseInt(process.env.EMAIL_PORT) || 587,
        secure: false, // STARTTLS on port 587
        auth: {
          user: process.env.EMAIL_USER,
          pass: process.env.EMAIL_PASSWORD,
        },
      },
);

const MAIL_FROM =
  process.env.EMAIL_FROM ||
  (useMaildev
    ? "no-reply@cleancalicut.local"
    : process.env.EMAIL_USER || "no-reply@cleancalicut.local");

async function sendEmail(to, subject, text) {
  const canSend =
    useMaildev || (!!process.env.EMAIL_USER && !!process.env.EMAIL_PASSWORD);
  if (!canSend) {
    console.log("Email not configured; skipping:", subject);
    return;
  }
  await transporter.sendMail({
    from: '"Clean Calicut" <' + MAIL_FROM + ">",
    to: to,
    subject: subject,
    text: text,
  });
}

// ---------- Activity logging helper ----------
function logActivity(actor, type, description, ip) {
  try {
    db.prepare(
      "INSERT INTO activity_logs (actor_id, actor_name, actor_role, activity_type, description, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(
      actor ? actor.id : null,
      actor ? (actor.name || actor.email || "Unknown") : "System",
      actor ? actor.role : "system",
      type,
      description,
      ip || null,
      new Date().toISOString(),
    );
  } catch (e) {
    console.error("Activity log failed:", e.message);
  }
}

async function sendConfirmationEmail(b) {
  if (!b.email) return;
  const when = b.date.split("-").reverse().join("/") + ", " + b.slot;
  await sendEmail(
    b.email,
    "Pickup booked - ID " + b.id,
    "Hello " +
      b.name +
      ",\n\nYour waste pickup is booked.\n\n" +
      "Booking ID: " +
      b.id +
      "\nService: " +
      b.service +
      " (Rs. " +
      b.price +
      ")\n" +
      "Pickup: " +
      when +
      "\nAddress: " +
      b.address +
      ", " +
      b.area +
      "\n\n" +
      "Keep your booking ID to track your pickup.\n\nClean Calicut",
  );
}

// ---------- Helpers ----------
function isAdmin(user) {
  return user.role === "admin" || user.role === "superadmin";
}

function isCollector(user) {
  return user.role === "collector" || user.role === "admin";
}

// Every pickup status the system uses (admin, worker and customer flows).
const KNOWN_PICKUP_STATUSES = [
  "pending", "approved", "rejected", "scheduled", "accepted", "in_progress", "en_route",
  "arrived", "collecting", "collected", "completed", "unable_to_collect", "cancelled",
];
// Customers may cancel only before a worker has started on the pickup.
const CUSTOMER_CANCELLABLE_STATUSES = ["pending", "approved", "scheduled"];

// Booking IDs: "CD" + 6 random digits (same format as existing IDs, which are
// kept as they are). The old scheme used the last 6 digits of Date.now(),
// which repeats every 1,000 seconds. Random IDs are checked against the table
// and the insert itself is retried on a primary-key clash, so an ID can never
// be issued twice; if the 6-digit space ever gets crowded, it widens to 8.
function newBookingId() {
  const exists = db.prepare("SELECT 1 FROM pickups WHERE id = ?");
  for (let i = 0; i < 40; i++) {
    const digits = i < 30 ? 6 : 8;
    const id = "CD" + crypto.randomInt(10 ** (digits - 1), 10 ** digits);
    if (!exists.get(id)) return id;
  }
  throw new Error("Could not allocate a booking ID");
}

// End the sessions of the sign-in account linked to a worker record.
function revokeWorkerSessions(email) {
  if (!email) return 0;
  const u = db.prepare("SELECT id FROM users WHERE lower(email) = lower(?) AND role = 'collector'").get(email);
  return u ? revokeUserSessions(u.id) : 0;
}

function allowedStatuses() {
  return [
    "pending",
    "approved",
    "rejected",
    "scheduled",
    "collected",
    "completed",
    "cancelled",
  ];
}

// ---------- Auth routes ----------

// Health check
app.get("/api/health", function (req, res) {
  res.json({ ok: true, time: new Date().toISOString() });
});

// User registration (local, SQLite-based)
app.post("/api/auth/register", async function (req, res) {
  try {
    const { name, email, phone, password, role, address, district } =
      req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    if (password.length < 8) {
      return res
        .status(400)
        .json({ error: "Password must be at least 8 characters" });
    }
    const existing = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(email);
    if (existing) {
      return res.status(409).json({ error: "Email already registered" });
    }
    const isDev =
      process.env.NODE_ENV === "development" ||
      process.env.DEV_SKIP_EMAIL_VERIFICATION === "true";
    const isActive = isDev ? 1 : 0;

    // In production we always send a verification email.
    // In dev we skip it, unless DEV_SEND_VERIFICATION_EMAIL=true (useful for testing with MailDev).
    const sendVerification =
      !isDev || process.env.DEV_SEND_VERIFICATION_EMAIL === "true";

    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.default.hash(password, 10);
    // Always assign "user" role on registration — never trust client-supplied role
    const userRole = "user";

    const info = db
      .prepare(
        "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        email,
        name || "",
        phone || "",
        userRole,
        address || "",
        district || "",
        passwordHash,
        isActive,
        new Date().toISOString(),
      );
    const userId = info.lastInsertRowid;

    if (sendVerification) {
      // Create email verification token
      const verifyToken = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
      db.prepare(
        "INSERT INTO password_reset_tokens (user_id, token, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)",
      ).run(
        userId,
        verifyToken,
        expiresAt.toISOString(),
        new Date().toISOString(),
      );

      // Send verification email
      const verifyUrl =
        (process.env.FRONTEND_URL || "http://localhost:8000") +
        "/verify-email.html?token=" +
        verifyToken;
      try {
        await sendEmail(
          email,
          "Verify your email - Clean Calicut",
          "Hello " +
            (name || "") +
            ",\n\nPlease verify your email address by clicking the link below:\n" +
            verifyUrl +
            "\n\nThis link expires in 24 hours.\n\nClean Calicut",
        );
      } catch (e) {
        console.error("Verification email could not be sent:", e.message);
      }
    }

    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(userId);

    if (isDev) {
      // Auto-login in development mode
      const token = createSession(userId);
      res.json({ ok: true, user, token, requiresVerification: false });
    } else {
      res.json({ ok: true, user, requiresVerification: true });
    }
  } catch (e) {
    console.error("Registration failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Admin promotion (secure, token-based) ----------
// Promote an existing user to admin using a setup token from .env
// Usage: POST /api/admin/promote { email, setupToken }
app.post("/api/admin/promote", async function (req, res) {
  try {
    const { email, setupToken } = req.body || {};
    const expectedToken = process.env.SETUP_TOKEN;
    if (!expectedToken || !setupToken || setupToken !== expectedToken) {
      return res.status(403).json({ error: "Invalid or missing setup token" });
    }
    if (!email) {
      return res.status(400).json({ error: "Email is required" });
    }
    const user = db
      .prepare("SELECT id, email, role FROM users WHERE email = ?")
      .get(email);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    if (user.role === "admin") {
      return res.json({
        ok: true,
        message: "User is already an admin",
        user: { id: user.id, email: user.email, role: user.role },
      });
    }
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    res.json({
      ok: true,
      message: "User promoted to admin",
      user: { id: user.id, email: user.email, role: "admin" },
    });
  } catch (e) {
    console.error("Admin promotion failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// User login (local, SQLite-based)
app.post("/api/auth/login", async function (req, res) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    if (!user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }
    if (!user.is_active) {
      return res.status(401).json({ error: "Account is deactivated" });
    }
    // A worker whose worker record was deactivated by the Super Admin is
    // treated as deactivated too (their sessions were revoked at that moment).
    if (user.role === "collector") {
      const linked = db.prepare("SELECT is_active FROM collectors WHERE lower(email) = lower(?) ORDER BY id LIMIT 1").get(user.email);
      if (linked && !linked.is_active) {
        return res.status(401).json({ error: "Account is deactivated" });
      }
    }
    const bcrypt = await import("bcryptjs");
    const valid = await bcrypt.default.compare(
      password,
      user.password_hash || "",
    );
    if (!valid) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Create session
    const token = createSession(user.id);

    const { password_hash, ...userWithoutHash } = user;
    res.json({
      ok: true,
      user: userWithoutHash,
      token: token,
      requiresVerification: !user.is_active,
    });
  } catch (e) {
    console.error("Login failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// User logout
app.post("/api/auth/logout", requireAuth, function (req, res) {
  deleteSession(req.user.sessionToken);
  res.json({ ok: true });
});

// Current signed-in user, read from SQLite via the session token. Pages use
// this to decide access and redirects instead of trusting localStorage.
app.get("/api/auth/me", requireAuth, function (req, res) {
  const { sessionToken, ...user } = req.user;
  res.json({ ok: true, user });
});

// Request password reset
app.post("/api/auth/reset-password", async function (req, res) {
  try {
    const { email } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: "Email is required" });
    }
    const user = db
      .prepare("SELECT id, email FROM users WHERE email = ?")
      .get(email);
    if (!user) {
      // Don't reveal whether email exists
      return res.json({
        ok: true,
        message: "If the email exists, a reset link has been sent.",
      });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 1 * 60 * 60 * 1000); // 1 hour
    db.prepare(
      "INSERT INTO password_reset_tokens (user_id, token, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)",
    ).run(
      user.id,
      resetToken,
      expiresAt.toISOString(),
      new Date().toISOString(),
    );

    const resetUrl =
      (process.env.FRONTEND_URL || "http://localhost:8000") +
      "/reset-password.html?token=" +
      resetToken;
    try {
      await sendEmail(
        email,
        "Reset your password - Clean Calicut",
        "You requested a password reset. Click the link below to set a new password:\n" +
          resetUrl +
          "\n\nThis link expires in 1 hour.\n\nClean Calicut",
      );
    } catch (e) {
      console.log("Password reset email could not be sent:", e.message);
    }

    res.json({
      ok: true,
      message: "If the email exists, a reset link has been sent.",
    });
  } catch (e) {
    console.error("Reset password failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Confirm password reset
app.post("/api/auth/confirm-reset-password", async function (req, res) {
  try {
    const { token, password } = req.body || {};
    if (!token || !password) {
      return res.status(400).json({ error: "Token and password are required" });
    }
    if (password.length < 8) {
      return res
        .status(400)
        .json({ error: "Password must be at least 8 characters" });
    }

    const row = db
      .prepare(
        "SELECT * FROM password_reset_tokens WHERE token = ? AND used = 0",
      )
      .get(token);
    if (!row) {
      return res
        .status(400)
        .json({ error: "Invalid or already used reset token" });
    }
    if (new Date(row.expires_at) < new Date()) {
      return res.status(400).json({ error: "Reset token has expired" });
    }

    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.default.hash(password, 10);

    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
      passwordHash,
      row.user_id,
    );
    db.prepare("UPDATE password_reset_tokens SET used = 1 WHERE id = ?").run(
      row.id,
    );

    res.json({ ok: true, message: "Password has been reset successfully." });
  } catch (e) {
    console.error("Confirm reset password failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Verify email
app.post("/api/auth/verify-email", async function (req, res) {
  try {
    const { token } = req.body || {};
    if (!token) {
      return res.status(400).json({ error: "Token is required" });
    }

    const row = db
      .prepare(
        "SELECT * FROM password_reset_tokens WHERE token = ? AND used = 0",
      )
      .get(token);
    if (!row) {
      return res
        .status(400)
        .json({ error: "Invalid or already used verification token" });
    }
    if (new Date(row.expires_at) < new Date()) {
      return res.status(400).json({ error: "Verification token has expired" });
    }

    db.prepare("UPDATE users SET is_active = 1 WHERE id = ?").run(row.user_id);
    db.prepare("UPDATE password_reset_tokens SET used = 1 WHERE id = ?").run(
      row.id,
    );

    res.json({ ok: true, message: "Email verified successfully." });
  } catch (e) {
    console.error("Verify email failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Users ----------

// Create user profile (admin or self)
app.post("/api/users", requireAuth, async function (req, res) {
  try {
    const caller = req.user;
    const { email, name, phone, role, address, district, password } =
      req.body || {};
    if (!email) {
      return res.status(400).json({ error: "email is required" });
    }
    if (!isAdmin(caller) && caller.email !== email) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const newRole = role || "user";
    if (!["user", "collector", "admin", "superadmin"].includes(newRole)) {
      return res.status(400).json({ error: "Invalid role" });
    }
    // Admin and Super Admin accounts can only be created by the Super Admin;
    // non-staff callers can only create customer accounts.
    if ((newRole === "admin" || newRole === "superadmin") && caller.role !== "superadmin") {
      return res.status(403).json({ error: "Only the Super Admin can create administrator accounts" });
    }
    if (!isAdmin(caller) && newRole !== "user") {
      return res.status(403).json({ error: "Forbidden" });
    }
    const existing = db
      .prepare("SELECT id FROM users WHERE email = ?")
      .get(email);
    if (existing) {
      return res.status(409).json({ error: "Email already exists" });
    }
    let passwordHash = null;
    if (password) {
      const bcrypt = await import("bcryptjs");
      passwordHash = bcrypt.default.hashSync(password, 10);
    }
    const info = db
      .prepare(
        "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
      )
      .run(
        email,
        name || "",
        phone || "",
        newRole,
        address || "",
        district || "",
        passwordHash,
        new Date().toISOString(),
      );
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(info.lastInsertRowid);
    res.json({ ok: true, user });
  } catch (e) {
    console.error("Create user failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Get user profile
app.get("/api/users/:id", requireAuth, function (req, res) {
  try {
    const caller = req.user;
    const targetId = parseInt(req.params.id, 10);
    if (caller.role !== "admin" && caller.id !== targetId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch (e) {
    console.error("Get user failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Update user profile
app.patch("/api/users/:id", requireAuth, async function (req, res) {
  try {
    const caller = req.user;
    const targetId = parseInt(req.params.id, 10);
    const isAdminFlag = caller.role === "admin";
    const isSelf = caller.id === targetId;
    if (!isAdmin(caller) && !isSelf) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const target = db.prepare("SELECT * FROM users WHERE id = ?").get(targetId);
    if (!target) return res.status(404).json({ error: "User not found" });
    // Administrator and Super Admin accounts are managed only by the Super
    // Admin (through /api/superadmin/*). An admin may edit their own profile.
    if (caller.role === "admin" && !isSelf && (target.role === "admin" || target.role === "superadmin")) {
      return res.status(403).json({ error: "Administrator accounts can only be managed by the Super Admin" });
    }

    const body = req.body || {};
    const updates = {};
    const text = (v) => (v == null ? "" : String(v).trim());

    if (body.name !== undefined) {
      const name = text(body.name);
      if (name.length < 2 || name.length > 100) {
        return res.status(400).json({ error: "Full name must be between 2 and 100 characters" });
      }
      updates.name = name;
    }
    if (body.phone !== undefined) {
      const phone = text(body.phone);
      if (phone && !/^\+?[0-9][0-9 -]{6,18}$/.test(phone)) {
        return res.status(400).json({ error: "Please enter a valid phone number" });
      }
      updates.phone = phone;
    }
    if (body.address !== undefined) {
      const address = text(body.address);
      if (address.length > 300) return res.status(400).json({ error: "Address must be 300 characters or fewer" });
      updates.address = address;
    }
    if (body.district !== undefined) {
      const district = text(body.district);
      if (district.length > 100) return res.status(400).json({ error: "District must be 100 characters or fewer" });
      updates.district = district;
    }
    if (body.email !== undefined) {
      const email = text(body.email).toLowerCase();
      if (email !== String(target.email || "").toLowerCase()) {
        // Sign-in looks accounts up by email, so a user may not take over
        // another account's email; only admins can change it, and it must be unique.
        if (!isAdmin(caller)) {
          return res.status(403).json({ error: "Your email address cannot be changed here. Please contact support." });
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return res.status(400).json({ error: "Please enter a valid email address" });
        }
        const taken =
          db.prepare("SELECT id FROM users WHERE lower(email) = ? AND id != ?").get(email, targetId) ||
          db.prepare("SELECT id FROM collectors WHERE lower(email) = ? AND lower(email) != lower(?)").get(email, target.email);
        if (taken) return res.status(409).json({ error: "An account with this email already exists" });
        updates.email = email;
      }
    }
    // Roles are never changed here (the Super Admin has dedicated routes), so
    // no one can grant themselves or anyone else admin or super admin rights.
    if (body.role !== undefined && String(body.role) !== String(target.role)) {
      return res.status(403).json({ error: "Account roles can only be changed by the Super Admin" });
    }
    if (body.is_active !== undefined) {
      const v = body.is_active;
      const active = v === true || v === 1 || v === "1" ? 1 : 0;
      if (active !== (target.is_active ? 1 : 0)) {
        if (!isAdminFlag || isSelf) {
          return res.status(403).json({ error: "You cannot change this account's status" });
        }
        updates.is_active = active;
      }
    }
    let passwordChanged = false;
    if (body.password !== undefined) {
      const password = String(body.password);
      if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: "New password must be between 8 and 128 characters" });
      }
      const bcrypt = (await import("bcryptjs")).default;
      // Changing your own password always needs the current one, checked here
      // on the server. Admins may still reset another user's password.
      if (isSelf || !isAdmin(caller)) {
        const current = body.current_password == null ? "" : String(body.current_password);
        const ok = current && (await bcrypt.compare(current, target.password_hash || ""));
        if (!ok) return res.status(400).json({ error: "Current password is incorrect" });
        if (await bcrypt.compare(password, target.password_hash || "")) {
          return res.status(400).json({ error: "New password must be different from the current one" });
        }
      }
      updates.password_hash = await bcrypt.hash(password, 10);
      passwordChanged = true;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }

    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    let otherSessionsEnded = 0;
    db.transaction(function () {
      db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...Object.values(updates), targetId);
      // A worker's linked collectors record (matched by email) stays in step.
      if (target.role === "collector") {
        const linked = {};
        if (updates.name !== undefined) linked.name = updates.name;
        if (updates.phone !== undefined) linked.phone = updates.phone;
        if (updates.email !== undefined) linked.email = updates.email;
        if (Object.keys(linked).length) {
          linked.updated_at = new Date().toISOString();
          db.prepare(
            "UPDATE collectors SET " + Object.keys(linked).map((f) => f + " = ?").join(", ") + " WHERE lower(email) = lower(?)",
          ).run(...Object.values(linked), target.email);
        }
      }
      // A deactivated account is signed out everywhere immediately.
      if (updates.is_active === 0) {
        otherSessionsEnded = db.prepare("DELETE FROM sessions WHERE user_id = ?").run(targetId).changes;
      }
      // After a password change, sign out every other session of this account.
      if (passwordChanged) {
        otherSessionsEnded = db
          .prepare("DELETE FROM sessions WHERE user_id = ? AND token != ?")
          .run(targetId, isSelf ? caller.sessionToken : "").changes;
      }
    })();

    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    res.json({ ok: true, user, passwordChanged, otherSessionsEnded });
  } catch (e) {
    console.error("Update user failed:", e.message);
    res.status(500).json({ error: "Could not update the account" });
  }
});

// List users (admin only)
app.get("/api/users", requireAuth, function (req, res) {
  try {
    const caller = req.user;
    if (!isAdmin(caller))
      return res.status(403).json({ error: "Admin only" });
    const users = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users ORDER BY created_at DESC",
      )
      .all();
    res.json(users);
  } catch (e) {
    console.error("List users failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Pickup requests ----------

// Create pickup request
app.post("/api/pickups", requireAuth, async function (req, res) {
  const b = req.body || {};
  if (!b.name || !b.phone || !b.address || !b.pickup_date) {
    return res.status(400).json({ error: "Missing required details" });
  }
  if (!/^[0-9]{10}$/.test(b.phone)) {
    return res.status(400).json({ error: "Phone must be 10 digits" });
  }

  const user = req.user;
  const price = Number(b.price) || 0;
  const now = new Date().toISOString();
  const wasteType = b.waste_type || b.service || "";
  const quantity = b.quantity || "1";
  const pickupAddress = b.pickup_address || b.address || "";
  const district = b.district || b.area || "";

  // The pickup and its first history entry are written together. The ID is
  // allocated inside the transaction; on the (unlikely) primary-key clash with
  // a concurrent writer the whole insert is retried with a fresh ID.
  const insertPickup = db.transaction(function () {
    const newId = newBookingId();
    db.prepare(
      `INSERT INTO pickups
        (id, user_id, service, price, waste_type, quantity, pickup_address, district, pickup_date, date, slot, status, name, phone, email, address, area, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      newId,
      user.id,
      wasteType,
      price,
      wasteType,
      quantity,
      pickupAddress,
      district,
      b.pickup_date,
      b.pickup_date,
      b.slot || "",
      b.name,
      b.phone,
      b.email || "",
      b.address,
      b.area || "",
      b.notes || "",
      now,
      now,
    );
    db.prepare(
      "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'pending', ?, ?, NULL, 'pending', ?, 'Pickup request created', ?)",
    ).run(newId, now, newId, user.id, now);
    return newId;
  });
  let id = null;
  for (let attempt = 0; attempt < 5 && !id; attempt++) {
    try {
      id = insertPickup();
    } catch (e) {
      if (e && e.code === "SQLITE_CONSTRAINT_PRIMARYKEY") continue;
      console.error("Create pickup failed:", e.message);
      return res.status(500).json({ error: "Could not save the booking. Please try again." });
    }
  }
  if (!id) return res.status(503).json({ error: "Could not save the booking. Please try again." });

  const booking = {
    id,
    waste_type: wasteType,
    quantity,
    pickup_address: pickupAddress,
    district,
    pickup_date: b.pickup_date,
    status: "pending",
    name: b.name,
    phone: b.phone,
    email: b.email,
    address: b.address,
    area: b.area,
    date: b.date,
    slot: b.slot,
    notes: b.notes,
  };

  let emailSent = false;
  let emailError = "";
  if (booking.email) {
    try {
      await sendConfirmationEmail(booking);
      emailSent = true;
    } catch (e) {
      emailSent = false;
      console.log("Pickup confirmation email could not be sent:", e.message);
    }
  }

  res.json({ booking, emailSent, emailError });
});

// List pickups (user sees own; admin/superadmin sees all; collector sees assigned)
app.get("/api/pickups", requireAuth, function (req, res) {
  const user = req.user;
  let rows;
  if (user.role === "admin" || user.role === "superadmin") {
    rows = db.prepare("SELECT * FROM pickups ORDER BY created_at DESC").all();
  } else if (user.role === "collector") {
    // assigned_collector_id holds a collectors.id, not a users.id
    const collectorId = getCollectorIdForUser(user);
    rows = collectorId
      ? db
          .prepare(
            "SELECT * FROM pickups WHERE assigned_collector_id = ? ORDER BY created_at DESC",
          )
          .all(collectorId)
      : [];
  } else {
    rows = db
      .prepare(
        "SELECT * FROM pickups WHERE user_id = ? ORDER BY created_at DESC",
      )
      .all(user.id);
  }
  res.json(rows);
});

// Get one pickup
app.get("/api/pickups/:id", requireAuth, function (req, res) {
  const row = db
    .prepare("SELECT * FROM pickups WHERE id = ?")
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });
  const user = req.user;
  if (
    user.role !== "admin" &&
    user.role !== "superadmin" &&
    row.user_id !== user.id &&
    row.assigned_collector_id !== user.id
  ) {
    return res.status(403).json({ error: "Forbidden" });
  }
  res.json(row);
});

// Update pickup request details.
// Status is never changed here: it moves only through the workflow routes
// (/api/admin/pickups/:id/status, /api/worker/pickups/:id, /api/pickups/:id/cancel,
// /api/pickups/:id/assign_collector and the Super Admin edit), which validate
// transitions and record history. Customers may edit their own request only
// while it is still pending; admins may correct details at any time.
app.patch("/api/pickups/:id", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = isAdmin(user);

  const row = db
    .prepare("SELECT * FROM pickups WHERE id = ?")
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (!isAdminFlag && row.user_id !== user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }
  if (req.body && (req.body.status !== undefined || req.body.assigned_collector_id !== undefined)) {
    return res.status(400).json({
      error: "Status and worker assignment cannot be changed here. Use the pickup workflow actions instead.",
    });
  }
  if (!isAdminFlag && row.status !== "pending") {
    return res.status(409).json({
      error: "This request can no longer be edited because it is " + String(row.status).replace(/_/g, " ") + ".",
    });
  }

  const allowedFields = [
    "waste_type",
    "quantity",
    "pickup_address",
    "district",
    "pickup_date",
    "notes",
  ];
  const updates = {};
  for (const field of allowedFields) {
    if (req.body[field] !== undefined) updates[field] = req.body[field];
  }
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: "No fields to update" });
  }

  updates.updated_at = new Date().toISOString();
  const setClause = Object.keys(updates)
    .map((f) => f + " = ?")
    .join(", ");
  const values = Object.values(updates);
  // Optimistic guard: a customer edit only applies if the request is still
  // pending at the moment of writing.
  const guard = isAdminFlag ? "" : " AND status = 'pending'";
  const info = db
    .prepare("UPDATE pickups SET " + setClause + " WHERE id = ?" + guard)
    .run(...values, req.params.id);
  if (info.changes === 0) {
    return res.status(409).json({ error: "This request was updated by someone else. Please reload and try again." });
  }

  res.json({ ok: true, id: req.params.id });
});

// Cancel pickup request.
// Customers: only their own request, and only before a worker has started
// (pending, approved, scheduled). Admins / Super Admin: wherever the admin
// workflow allows "cancelled". Completed, collected, rejected and in-progress
// pickups can never be cancelled by a customer.
app.patch("/api/pickups/:id/cancel", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = isAdmin(user);

  const row = db
    .prepare("SELECT * FROM pickups WHERE id = ?")
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (row.user_id !== user.id && !isAdminFlag) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const canCancel = isAdminFlag
    ? (ADMIN_TRANSITIONS[row.status] || []).includes("cancelled")
    : CUSTOMER_CANCELLABLE_STATUSES.includes(row.status);
  if (!canCancel) {
    return res.status(409).json({
      error: "A pickup that is " + String(row.status).replace(/_/g, " ") + " can no longer be cancelled.",
    });
  }

  const now = new Date().toISOString();
  const done = db.transaction(function () {
    // Only cancel if the status has not changed since it was read.
    const info = db
      .prepare("UPDATE pickups SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = ?")
      .run(now, req.params.id, row.status);
    if (info.changes === 0) return false;
    db.prepare(
      "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'cancelled', ?, ?, ?, 'cancelled', ?, 'Pickup cancelled', ?)",
    ).run(req.params.id, now, req.params.id, row.status, user.id, now);
    return true;
  })();
  if (!done) {
    return res.status(409).json({ error: "This pickup was just updated. Please reload and try again." });
  }

  res.json({ ok: true, id: req.params.id, status: "cancelled" });
});

// Delete pickup request (admin only)
app.delete("/api/pickups/:id", requireAuth, function (req, res) {
  const caller = req.user;
  if (!isAdmin(caller)) {
    return res.status(403).json({ error: "Admin only" });
  }

  const row = db
    .prepare("SELECT * FROM pickups WHERE id = ?")
    .get(req.params.id);
  if (!row) {
    return res.status(404).json({ error: "Pickup not found" });
  }

  // Delete status history first (foreign key)
  db.prepare("DELETE FROM status_history WHERE request_id = ?").run(
    req.params.id,
  );
  // Delete the pickup
  db.prepare("DELETE FROM pickups WHERE id = ?").run(req.params.id);

  res.json({
    ok: true,
    id: req.params.id,
    message: "Pickup deleted successfully",
  });
});

// Create collector
app.post("/api/collectors", requireAuth, function (req, res) {
  const caller = req.user;
  // Worker records are created by administrators only (workers cannot add
  // or impersonate other workers).
  if (!isAdmin(caller)) {
    return res.status(403).json({ error: "Admin only" });
  }

  const {
    name,
    email,
    phone,
    vehicle_number,
    district,
    availability,
    is_active,
  } = req.body || {};
  if (!name || !email) {
    return res.status(400).json({ error: "name and email are required" });
  }

  const now = new Date().toISOString();
  const info = db
    .prepare(
      "INSERT INTO collectors (name, email, phone, vehicle_number, district, availability, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .run(
      name,
      email,
      phone || "",
      vehicle_number || "",
      district || "",
      availability || "available",
      is_active !== undefined ? (is_active ? 1 : 0) : 1,
      now,
      now,
    );

  const collector = db
    .prepare("SELECT * FROM collectors WHERE id = ?")
    .get(info.lastInsertRowid);
  res.json({ ok: true, collector });
});

// List collectors
app.get("/api/collectors", requireAuth, function (req, res) {
  const caller = req.user;
  if (!isAdmin(caller) && caller.role !== "collector") {
    return res.status(403).json({ error: "Forbidden" });
  }
  const collectors = db
    .prepare("SELECT * FROM collectors ORDER BY created_at DESC")
    .all();
  res.json(collectors);
});

// Assign collector to pickup request (admin only)
app.patch(
  "/api/pickups/:id/assign_collector",
  requireAuth,
  function (req, res) {
    const caller = req.user;
    if (!isAdmin(caller))
      return res.status(403).json({ error: "Admin only" });

    const { collector_id } = req.body || {};
    if (!collector_id) {
      return res.status(400).json({ error: "collector_id is required" });
    }

    const row = db
      .prepare("SELECT * FROM pickups WHERE id = ?")
      .get(req.params.id);
    if (!row)
      return res.status(404).json({ error: "Pickup request not found" });

    const collector = db
      .prepare("SELECT id, name, is_active FROM collectors WHERE id = ?")
      .get(collector_id);
    if (!collector) return res.status(404).json({ error: "Worker not found" });
    if (!collector.is_active) {
      return res.status(400).json({ error: "This worker account is inactive and cannot be assigned" });
    }
    if (!ADMIN_ASSIGNABLE_STATUSES.includes(row.status)) {
      return res.status(409).json({
        error: "A pickup that is " + String(row.status).replace(/_/g, " ") + " cannot be assigned",
      });
    }

    const previousStatus = row.status;
    const now = new Date().toISOString();

    db.prepare(
      "UPDATE pickups SET assigned_collector_id = ?, status = 'scheduled', updated_at = ? WHERE id = ?",
    ).run(String(collector.id), now, req.params.id);
    logActivity(
      caller,
      "pickup_assign",
      "Assigned pickup " + req.params.id + " to worker " + collector.name + " (#" + collector.id + ")",
      req.ip,
    );

    if (previousStatus !== "scheduled") {
      db.prepare(
        "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'scheduled', ?, ?, ?, 'scheduled', ?, 'Collector assigned', ?)",
      ).run(req.params.id, now, req.params.id, previousStatus, caller.id, now);
    }

    res.json({
      ok: true,
      id: req.params.id,
      collector_id: String(collector.id),
      status: "scheduled",
    });
  },
);

// ---------- Waste categories ----------

// List waste categories
app.get("/api/categories", function (req, res) {
  res.json(
    db
      .prepare(
        "SELECT * FROM waste_categories WHERE is_active = 1 ORDER BY name",
      )
      .all(),
  );
});

// Add waste category (admin only)
app.post("/api/categories", requireAuth, function (req, res) {
  const caller = req.user;
  if (!isAdmin(caller))
    return res.status(403).json({ error: "Admin only" });

  const { name, description } = req.body || {};
  if (!name) return res.status(400).json({ error: "name is required" });

  const now = new Date().toISOString();
  const info = db
    .prepare(
      "INSERT INTO waste_categories (name, description, is_active, base_price) VALUES (?, ?, 1, 0)",
    )
    .run(name, description || "");
  const cat = db
    .prepare("SELECT * FROM waste_categories WHERE id = ?")
    .get(info.lastInsertRowid);
  res.json({ ok: true, category: cat });
});

// Update waste category (admin only)
app.patch("/api/categories/:id", requireAuth, function (req, res) {
  const caller = req.user;
  if (!isAdmin(caller))
    return res.status(403).json({ error: "Admin only" });

  const { name, description, is_active } = req.body || {};
  const updates = {};
  if (name !== undefined) updates.name = name;
  if (description !== undefined) updates.description = description;
  if (is_active !== undefined) updates.is_active = is_active ? 1 : 0;
  updates.updated_at = new Date().toISOString();

  if (Object.keys(updates).length === 0)
    return res.status(400).json({ error: "No fields to update" });

  const setClause = Object.keys(updates)
    .map((f) => f + " = ?")
    .join(", ");
  const values = Object.values(updates);
  values.push(req.params.id);
  db.prepare("UPDATE waste_categories SET " + setClause + " WHERE id = ?").run(
    ...values,
  );
  res.json({ ok: true, id: req.params.id });
});

// ---------- Status history ----------

// Get status history for a pickup request
app.get("/api/pickups/:id/status_history", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = user.role === "admin";
  const isCollectorFlag = user.role === "collector" || user.role === "admin";

  const row = db
    .prepare("SELECT * FROM pickups WHERE id = ?")
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (
    row.user_id !== user.id &&
    !isAdminFlag &&
    row.assigned_collector_id !== user.id
  ) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const history = db
    .prepare(
      "SELECT * FROM status_history WHERE request_id = ? ORDER BY updated_at DESC",
    )
    .all(req.params.id);
  res.json(history);
});

// ---------- Notifications ----------

// Create notification
app.post("/api/notifications", requireAuth, function (req, res) {
  const caller = req.user;
  const isAdminFlag = caller.role === "admin";
  const { user_id, title, message, type } = req.body || {};

  if (!user_id || !title || !message) {
    return res
      .status(400)
      .json({ error: "user_id, title, and message are required" });
  }

  if (!isAdminFlag && parseInt(user_id, 10) !== caller.id) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const now = new Date().toISOString();
  const info = db
    .prepare(
      "INSERT INTO notifications (user_id, title, message, type, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)",
    )
    .run(user_id, title, message, type || "info", now);

  const notification = db
    .prepare("SELECT * FROM notifications WHERE id = ?")
    .get(info.lastInsertRowid);
  res.json({ ok: true, notification });
});

// List notifications for a user
app.get("/api/notifications", requireAuth, function (req, res) {
  const caller = req.user;
  const userId = req.query.user_id || caller.id;

  if (parseInt(userId, 10) !== caller.id && !isAdmin(caller)) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const notifications = db
    .prepare(
      "SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC",
    )
    .all(userId);
  res.json(notifications);
});

// Mark notification as read
app.patch("/api/notifications/:id/read", requireAuth, function (req, res) {
  const caller = req.user;
  const notification = db
    .prepare("SELECT * FROM notifications WHERE id = ?")
    .get(req.params.id);
  if (!notification)
    return res.status(404).json({ error: "Notification not found" });

  if (notification.user_id !== caller.id && !isAdmin(caller)) {
    return res.status(403).json({ error: "Forbidden" });
  }

  db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ?").run(
    req.params.id,
  );
  res.json({ ok: true, id: req.params.id });
});

// ---------- Stats ----------

app.get("/api/stats", requireAuth, function (req, res) {
  const user = req.user;
  if (user.role !== "admin")
    return res.status(403).json({ error: "Admin only" });

  const total = db.prepare("SELECT COUNT(*) AS c FROM pickups").get().c;
  const pending = db
    .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'pending'")
    .get().c;
  const scheduled = db
    .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'scheduled'")
    .get().c;
  const collected = db
    .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'collected'")
    .get().c;
  const cancelled = db
    .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'cancelled'")
    .get().c;
  const users = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;

  res.json({ total, pending, scheduled, collected, cancelled, users });
});

// ============================================================================
// ADMIN API
// Role required: admin (the Super Admin may also call these). Admins manage
// customers, pickup requests and assignments; they cannot manage staff
// accounts or roles, which stay with the Super Admin.
// ============================================================================

function requireAdminRole(req, res, next) {
  if (!req.user || !isAdmin(req.user)) {
    return res.status(403).json({ error: "Admin access required" });
  }
  next();
}

// Pickup status groups used by the admin dashboard.
const ADMIN_ACTIVE_STATUSES = ["approved", "scheduled", "accepted", "in_progress", "en_route", "arrived", "collecting"];
const ADMIN_DONE_STATUSES = ["completed", "collected"];
// A worker may be (re)assigned while the pickup has not started collection.
const ADMIN_ASSIGNABLE_STATUSES = ["pending", "approved", "scheduled", "accepted", "unable_to_collect"];
// Status changes an admin may make. Completed, cancelled and rejected are final.
const ADMIN_TRANSITIONS = {
  pending: ["approved", "rejected", "cancelled"],
  approved: ["rejected", "cancelled"],
  scheduled: ["completed", "cancelled"],
  accepted: ["completed", "cancelled"],
  in_progress: ["completed", "cancelled"],
  en_route: ["completed", "cancelled"],
  arrived: ["completed", "cancelled"],
  collecting: ["completed", "cancelled"],
  collected: ["completed"],
  unable_to_collect: ["approved", "cancelled"],
};
const PICKUP_DATE_SQL = "COALESCE(NULLIF(p.pickup_date, ''), p.date)";

function localDay(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

// Dashboard overview counts
app.get("/api/admin/overview", requireAuth, requireAdminRole, function (req, res) {
  try {
    const today = localDay(new Date());
    const p = db
      .prepare(
        "SELECT COUNT(*) AS total," +
          " COALESCE(SUM(p.status = 'pending'), 0) AS pending," +
          " COALESCE(SUM(p.status IN (" + sqlList(ADMIN_ACTIVE_STATUSES) + ")), 0) AS approved," +
          " COALESCE(SUM(p.status IN (" + sqlList(ADMIN_DONE_STATUSES) + ")), 0) AS completed," +
          " COALESCE(SUM(p.status = 'rejected'), 0) AS rejected," +
          " COALESCE(SUM(p.status = 'cancelled'), 0) AS cancelled," +
          " COALESCE(SUM(p.status = 'unable_to_collect'), 0) AS unableToCollect," +
          " COALESCE(SUM(p.assigned_collector_id IS NULL AND p.status IN ('pending','approved')), 0) AS unassigned," +
          " COALESCE(SUM(" + PICKUP_DATE_SQL + " = ? AND p.status IN (" + sqlList(ADMIN_ACTIVE_STATUSES) + ")), 0) AS today" +
          " FROM pickups p",
      )
      .get(today);
    const w = db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(is_active = 1), 0) AS active," +
          " COALESCE(SUM(is_active = 1 AND availability = 'available'), 0) AS available FROM collectors",
      )
      .get();
    const customers = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'user'").get().c;
    res.json({
      totalPickups: p.total,
      pendingPickups: p.pending,
      approvedPickups: p.approved,
      completedPickups: p.completed,
      rejectedPickups: p.rejected,
      cancelledPickups: p.cancelled,
      unableToCollect: p.unableToCollect,
      unassignedPickups: p.unassigned,
      todaysCollections: p.today,
      totalWorkers: w.total,
      activeWorkers: w.active,
      availableWorkers: w.available,
      totalCustomers: customers,
      date: today,
    });
  } catch (e) {
    console.error("Admin overview failed:", e.message);
    res.status(500).json({ error: "Could not load overview" });
  }
});

// Customer accounts (role 'user' only) with their pickup counts
app.get("/api/admin/users", requireAuth, requireAdminRole, function (req, res) {
  try {
    const rows = db
      .prepare(
        "SELECT u.id, u.email, u.name, u.phone, u.address, u.district, u.is_active, u.created_at," +
          " (SELECT COUNT(*) FROM pickups p WHERE p.user_id = u.id) AS pickups," +
          " (SELECT COUNT(*) FROM pickups p WHERE p.user_id = u.id AND p.status IN (" + sqlList(ADMIN_DONE_STATUSES) + ")) AS completed" +
          " FROM users u WHERE u.role = 'user' ORDER BY u.created_at DESC",
      )
      .all();
    res.json(rows);
  } catch (e) {
    console.error("Admin users failed:", e.message);
    res.status(500).json({ error: "Could not load users" });
  }
});

app.get("/api/admin/users/:id", requireAuth, requireAdminRole, function (req, res) {
  try {
    const user = db
      .prepare(
        "SELECT id, email, name, phone, address, district, is_active, created_at FROM users WHERE id = ? AND role = 'user'",
      )
      .get(parseInt(req.params.id, 10));
    if (!user) return res.status(404).json({ error: "Customer not found" });
    const pickups = db
      .prepare(
        "SELECT p.id, p.status, " + PICKUP_DATE_SQL + " AS pickup_date, p.slot, p.waste_type, p.quantity, p.created_at" +
          " FROM pickups p WHERE p.user_id = ? ORDER BY p.created_at DESC LIMIT 20",
      )
      .all(user.id);
    const total = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE user_id = ?").get(user.id).c;
    res.json({ user, pickups, totalPickups: total });
  } catch (e) {
    console.error("Admin user detail failed:", e.message);
    res.status(500).json({ error: "Could not load customer" });
  }
});

// Activate / deactivate a customer account (customers only)
app.patch("/api/admin/users/:id/status", requireAuth, requireAdminRole, function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const target = db.prepare("SELECT id, email, role, is_active FROM users WHERE id = ?").get(targetId);
    if (!target) return res.status(404).json({ error: "User not found" });
    if (target.role !== "user") {
      return res.status(403).json({ error: "Only customer accounts can be managed here" });
    }
    const v = (req.body || {}).is_active;
    if (v === undefined) return res.status(400).json({ error: "is_active is required" });
    const active = v === true || v === 1 || v === "1" ? 1 : 0;
    if (active === (target.is_active ? 1 : 0)) {
      return res.json({ ok: true, id: targetId, is_active: active, changed: false });
    }
    db.transaction(function () {
      db.prepare("UPDATE users SET is_active = ? WHERE id = ?").run(active, targetId);
      // Deactivation signs the customer out on every device immediately.
      if (!active) revokeUserSessions(targetId);
    })();
    logActivity(
      req.user,
      "user_status",
      (active ? "Activated" : "Deactivated") + " customer " + target.email,
      req.ip,
    );
    res.json({ ok: true, id: targetId, is_active: active, changed: true });
  } catch (e) {
    console.error("Admin user status failed:", e.message);
    res.status(500).json({ error: "Could not update the account status" });
  }
});

// Approve / reject / update a pickup's status through the allowed transitions
app.patch("/api/admin/pickups/:id/status", requireAuth, requireAdminRole, function (req, res) {
  try {
    const id = req.params.id;
    const body = req.body || {};
    const next = String(body.status || "");
    const remarks = body.remarks == null ? "" : String(body.remarks).trim().slice(0, 500);
    const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(id);
    if (!row) return res.status(404).json({ error: "Pickup request not found" });
    const allowed = ADMIN_TRANSITIONS[row.status] || [];
    if (!allowed.includes(next)) {
      return res.status(409).json({
        error: "A " + String(row.status).replace(/_/g, " ") + " pickup cannot be changed to " + next.replace(/_/g, " "),
        allowed,
      });
    }
    if (next === "rejected" && !remarks) {
      return res.status(400).json({ error: "Please give a reason for rejecting this request" });
    }
    const now = new Date().toISOString();
    // Reopening an unable-to-collect pickup releases it for reassignment.
    const clearAssignment = row.status === "unable_to_collect" && next === "approved";
    const changed = db.transaction(function () {
      const info = db
        .prepare(
          "UPDATE pickups SET status = ?, updated_at = ?" +
            (clearAssignment ? ", assigned_collector_id = NULL" : "") +
            " WHERE id = ? AND status = ?",
        )
        .run(next, now, id, row.status);
      if (info.changes !== 1) return false;
      db.prepare(
        "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(id, next, now, id, row.status, next, req.user.id, remarks || "Status updated by admin", now);
      return true;
    })();
    if (!changed) {
      return res.status(409).json({ error: "This pickup was changed by someone else. Please refresh and try again." });
    }
    logActivity(
      req.user,
      "pickup_status",
      "Changed pickup " + id + " from " + row.status + " to " + next + (remarks ? " (" + remarks + ")" : ""),
      req.ip,
    );
    const updated = db.prepare("SELECT * FROM pickups WHERE id = ?").get(id);
    res.json({ ok: true, pickup: updated, allowed_transitions: ADMIN_TRANSITIONS[next] || [] });
  } catch (e) {
    console.error("Admin pickup status failed:", e.message);
    res.status(500).json({ error: "Could not update the pickup status" });
  }
});

// Workers with availability and live assignment counts
app.get("/api/admin/workers", requireAuth, requireAdminRole, function (req, res) {
  try {
    const rows = db
      .prepare(
        "SELECT c.id, c.name, c.email, c.phone, c.vehicle_number, c.district, c.availability, c.is_active, c.created_at," +
          " COUNT(p.id) AS assigned_total," +
          " COALESCE(SUM(p.status IN (" + sqlList(ADMIN_ACTIVE_STATUSES) + ")), 0) AS active," +
          " COALESCE(SUM(p.status IN (" + sqlList(ADMIN_DONE_STATUSES) + ")), 0) AS completed," +
          " COALESCE(SUM(p.status = 'unable_to_collect'), 0) AS unable," +
          " EXISTS (SELECT 1 FROM users u WHERE lower(u.email) = lower(c.email) AND u.role = 'collector') AS has_login" +
          " FROM collectors c LEFT JOIN pickups p ON p.assigned_collector_id = c.id" +
          " GROUP BY c.id ORDER BY c.is_active DESC, c.name COLLATE NOCASE",
      )
      .all();
    res.json(rows);
  } catch (e) {
    console.error("Admin workers failed:", e.message);
    res.status(500).json({ error: "Could not load workers" });
  }
});

// Reports: pickup statistics, collection performance, worker performance
app.get("/api/admin/reports", requireAuth, requireAdminRole, function (req, res) {
  try {
    const days = { "30": 30, "90": 90, "365": 365 }[String((req.query || {}).range || "")] || null;
    const since = days ? new Date(Date.now() - days * 86400000).toISOString() : "0000";
    const statusRows = db
      .prepare("SELECT status, COUNT(*) AS c FROM pickups WHERE created_at >= ? GROUP BY status ORDER BY c DESC")
      .all(since);
    const monthly = db
      .prepare(
        "SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS requests," +
          " COALESCE(SUM(status IN (" + sqlList(ADMIN_DONE_STATUSES) + ")), 0) AS completed" +
          " FROM pickups WHERE created_at >= ? GROUP BY month ORDER BY month DESC LIMIT 12",
      )
      .all(since)
      .reverse();
    const wasteTypes = db
      .prepare(
        "SELECT COALESCE(NULLIF(waste_type, ''), 'Unspecified') AS category, COUNT(*) AS c FROM pickups WHERE created_at >= ? GROUP BY category ORDER BY c DESC",
      )
      .all(since);
    const areas = db
      .prepare(
        "SELECT COALESCE(NULLIF(district, ''), NULLIF(area, ''), 'Unspecified') AS area, COUNT(*) AS c FROM pickups WHERE created_at >= ? GROUP BY area ORDER BY c DESC LIMIT 8",
      )
      .all(since);
    const c = db
      .prepare(
        "SELECT COUNT(*) AS total," +
          " COALESCE(SUM(status IN (" + sqlList(ADMIN_DONE_STATUSES) + ")), 0) AS completed," +
          " COALESCE(SUM(status = 'unable_to_collect'), 0) AS unable," +
          " COALESCE(SUM(status = 'cancelled'), 0) AS cancelled," +
          " COALESCE(SUM(status = 'rejected'), 0) AS rejected," +
          " COALESCE(SUM(status IN (" + sqlList(ADMIN_ACTIVE_STATUSES) + ")), 0) AS active," +
          " COALESCE(SUM(status = 'pending'), 0) AS pending" +
          " FROM pickups WHERE created_at >= ?",
      )
      .get(since);
    const avg = db
      .prepare(
        "SELECT AVG((julianday(h.done_at) - julianday(p.created_at)) * 24) AS hours FROM pickups p" +
          " JOIN (SELECT request_id, MIN(changed_at) AS done_at FROM status_history WHERE new_status IN (" + sqlList(ADMIN_DONE_STATUSES) + ") GROUP BY request_id) h" +
          " ON h.request_id = p.id WHERE p.created_at >= ?",
      )
      .get(since).hours;
    const fieldOutcomes = c.completed + c.unable;
    const workers = db
      .prepare(
        "SELECT w.id, w.name, w.is_active, w.availability, COUNT(p.id) AS assigned," +
          " COALESCE(SUM(p.status IN (" + sqlList(ADMIN_DONE_STATUSES) + ")), 0) AS completed," +
          " COALESCE(SUM(p.status = 'unable_to_collect'), 0) AS unable," +
          " COALESCE(SUM(p.status IN (" + sqlList(ADMIN_ACTIVE_STATUSES) + ")), 0) AS active" +
          " FROM collectors w LEFT JOIN pickups p ON p.assigned_collector_id = w.id AND p.created_at >= ?" +
          " GROUP BY w.id ORDER BY completed DESC, assigned DESC, w.name COLLATE NOCASE",
      )
      .all(since)
      .map(function (w) {
        const outcomes = w.completed + w.unable;
        return Object.assign(w, { completionRate: outcomes ? Math.round((w.completed / outcomes) * 100) : null });
      });
    res.json({
      range: days ? String(days) : "all",
      since: days ? since : null,
      totals: c,
      statusBreakdown: statusRows,
      monthly,
      wasteTypes,
      areas,
      collection: {
        completed: c.completed,
        unable: c.unable,
        completionRate: fieldOutcomes ? Math.round((c.completed / fieldOutcomes) * 100) : null,
        avgHoursToComplete: avg == null ? null : Math.round(avg * 10) / 10,
      },
      workers,
    });
  } catch (e) {
    console.error("Admin reports failed:", e.message);
    res.status(500).json({ error: "Could not load reports" });
  }
});

// ============================================================================
// SUPER ADMIN API
// Role required: superadmin
// ============================================================================

function isSuperAdmin(user) {
  return user && user.role === "superadmin";
}

// ---------- Super Admin setup (first-time, protected by SETUP_TOKEN) ----------
// Promote an existing verified user to superadmin. One-time controlled method.
app.post("/api/superadmin/setup", async function (req, res) {
  try {
    const { email, setupToken } = req.body || {};
    const expectedToken = process.env.SETUP_TOKEN;
    if (!expectedToken || !setupToken || setupToken !== expectedToken) {
      return res.status(403).json({ error: "Invalid or missing setup token" });
    }
    if (!email) {
      return res.status(400).json({ error: "Email is required" });
    }
    const user = db
      .prepare("SELECT id, email, role, is_active FROM users WHERE email = ?")
      .get(email);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    if (!user.is_active) {
      return res.status(400).json({ error: "Account is not active" });
    }
    if (user.role === "superadmin") {
      return res.json({
        ok: true,
        message: "User is already a super admin",
        user: { id: user.id, email: user.email, role: user.role },
      });
    }
    db.prepare("UPDATE users SET role = 'superadmin' WHERE id = ?").run(user.id);
    logActivity(
      req.user,
      "superadmin_setup",
      "Promoted user " + email + " to super admin",
      req.ip,
    );
    res.json({
      ok: true,
      message: "User promoted to super admin",
      user: { id: user.id, email: user.email, role: "superadmin" },
    });
  } catch (e) {
    console.error("Super admin setup failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Dashboard statistics ----------
app.get("/api/superadmin/stats", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const totalUsers = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
    const activeUsers = db
      .prepare("SELECT COUNT(*) AS c FROM users WHERE is_active = 1")
      .get().c;
    const totalWorkers = db
      .prepare("SELECT COUNT(*) AS c FROM collectors")
      .get().c;
    const activeWorkers = db
      .prepare("SELECT COUNT(*) AS c FROM collectors WHERE is_active = 1")
      .get().c;
    const totalAdmins = db
      .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'")
      .get().c;
    const totalSuperAdmins = db
      .prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'superadmin'")
      .get().c;
    const totalPickups = db.prepare("SELECT COUNT(*) AS c FROM pickups").get().c;
    const pendingPickups = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'pending'")
      .get().c;
    const completedPickups = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'completed'")
      .get().c;
    const collectedPickups = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'collected'")
      .get().c;
    const cancelledPickups = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'cancelled'")
      .get().c;
    const totalRevenue = db
      .prepare("SELECT COALESCE(SUM(price), 0) AS c FROM pickups WHERE status IN ('completed','collected')")
      .get().c;

    res.json({
      totalUsers,
      activeUsers,
      inactiveUsers: totalUsers - activeUsers,
      totalWorkers,
      activeWorkers,
      inactiveWorkers: totalWorkers - activeWorkers,
      totalAdmins,
      totalSuperAdmins,
      totalPickups,
      pendingPickups,
      completedPickups,
      collectedPickups,
      cancelledPickups,
      totalRevenue,
    });
  } catch (e) {
    console.error("Super admin stats failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- User management ----------
app.get("/api/superadmin/users", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { search, status, page = 1, limit = 20 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "1=1";
    const params = [];

    if (search) {
      where += " AND (name LIKE ? OR email LIKE ? OR phone LIKE ?)";
      const s = "%" + search + "%";
      params.push(s, s, s);
    }
    if (status === "active") {
      where += " AND is_active = 1";
    } else if (status === "inactive") {
      where += " AND is_active = 0";
    } else if (status === "pending") {
      where += " AND is_active = 0";
    }

    const countRow = db
      .prepare("SELECT COUNT(*) AS c FROM users WHERE " + where)
      .get(...params);
    const total = countRow.c;

    const users = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE " +
          where +
          " ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .get(...params, l, offset) || [];

    // Note: .get returns a single row; use .all for multiple
    const allUsers = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE " +
          where +
          " ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);

    res.json({
      users: allUsers,
      total,
      page: p,
      limit: l,
      pages: Math.ceil(total / l),
    });
  } catch (e) {
    console.error("List users failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Get single user (superadmin)
app.get("/api/superadmin/users/:id", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch (e) {
    console.error("Get user failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.patch("/api/superadmin/users/:id", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const caller = req.user;
    const target = db
      .prepare("SELECT id, email, role FROM users WHERE id = ?")
      .get(targetId);
    if (!target) {
      return res.status(404).json({ error: "User not found" });
    }
    // Accept 1/0, "1"/"0" and true/false (the edit forms send booleans,
    // which SQLite cannot bind); everything else means inactive.
    if (req.body && req.body.is_active !== undefined) {
      const v = req.body.is_active;
      req.body.is_active = v === true || v === 1 || v === "1" || v === "true" ? 1 : 0;
    }
    // Prevent superadmin from deactivating themselves
    if (targetId === caller.id && req.body.is_active === 0) {
      return res.status(400).json({ error: "Cannot deactivate your own account" });
    }
    // Prevent demoting self from superadmin
    if (targetId === caller.id && req.body.role && req.body.role !== "superadmin") {
      return res.status(400).json({ error: "Cannot change your own superadmin role" });
    }
    const allowed = ["name", "email", "phone", "address", "district", "role", "is_active"];
    const updates = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.transaction(function () {
      db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...values);
      // Deactivation signs the account out everywhere immediately.
      if (updates.is_active === 0) revokeUserSessions(targetId);
    })();
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    logActivity(
      req.user,
      "user_update",
      "Updated user " + targetId + " (" + (target.email || "") + ")",
      req.ip,
    );
    res.json({ ok: true, user });
  } catch (e) {
    console.error("Update user failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Worker (collector) management ----------
app.get("/api/superadmin/workers", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { search, status, page = 1, limit = 20 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "1=1";
    const params = [];
    if (search) {
      where += " AND (name LIKE ? OR email LIKE ? OR phone LIKE ?)";
      const s = "%" + search + "%";
      params.push(s, s, s);
    }
    if (status === "active") where += " AND is_active = 1";
    else if (status === "inactive") where += " AND is_active = 0";

    const countRow = db
      .prepare("SELECT COUNT(*) AS c FROM collectors WHERE " + where)
      .get(...params);
    const total = countRow.c;
    const workers = db
      .prepare(
        "SELECT * FROM collectors WHERE " +
          where +
          " ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);
    res.json({ workers, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("List workers failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Get single worker (superadmin)
app.get("/api/superadmin/workers/:id", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const worker = db.prepare("SELECT * FROM collectors WHERE id = ?").get(targetId);
    if (!worker) return res.status(404).json({ error: "Worker not found" });
    res.json(worker);
  } catch (e) {
    console.error("Get worker failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Create worker (superadmin): a sign-in account (users, role "collector")
// plus its linked collectors record (linked by email), in one transaction.
app.post("/api/superadmin/workers", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const body = req.body || {};
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const phone = typeof body.phone === "string" ? body.phone.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const confirm = typeof body.confirm_password === "string" ? body.confirm_password : "";
    const district = typeof body.district === "string" ? body.district.trim() : "";

    if (name.length < 2 || name.length > 100) {
      return res.status(400).json({ error: "Full name must be between 2 and 100 characters" });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ error: "Please enter a valid email address" });
    }
    if (!/^\+?[0-9][0-9 -]{6,18}$/.test(phone)) {
      return res.status(400).json({ error: "Please enter a valid phone number" });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: "Password must be between 8 and 128 characters" });
    }
    if (password !== confirm) {
      return res.status(400).json({ error: "Passwords do not match" });
    }
    if (district) {
      const area = db
        .prepare("SELECT id FROM service_areas WHERE name = ? AND is_active = 1")
        .get(district);
      if (!area) return res.status(400).json({ error: "Please choose a valid assigned area" });
    }
    const emailTaken = function () {
      return (
        db.prepare("SELECT id FROM users WHERE lower(email) = ?").get(email) ||
        db.prepare("SELECT id FROM collectors WHERE lower(email) = ?").get(email)
      );
    };
    if (emailTaken()) {
      return res.status(409).json({ error: "An account with this email already exists" });
    }

    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.default.hash(password, 10);
    const now = new Date().toISOString();

    const created = db.transaction(function () {
      if (emailTaken()) return null; // re-check inside the transaction
      const userInfo = db
        .prepare(
          "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, 'collector', '', ?, ?, 1, ?)",
        )
        .run(email, name, phone, district, passwordHash, now);
      const collectorInfo = db
        .prepare(
          "INSERT INTO collectors (name, email, phone, vehicle_number, district, availability, is_active, created_at, updated_at) VALUES (?, ?, ?, '', ?, 'available', 1, ?, ?)",
        )
        .run(name, email, phone, district, now, now);
      return { userId: userInfo.lastInsertRowid, collectorId: collectorInfo.lastInsertRowid };
    })();
    if (!created) {
      return res.status(409).json({ error: "An account with this email already exists" });
    }

    const worker = db.prepare("SELECT * FROM collectors WHERE id = ?").get(created.collectorId);
    const user = db
      .prepare("SELECT id, email, name, phone, role, district, is_active, created_at FROM users WHERE id = ?")
      .get(created.userId);
    logActivity(req.user, "worker_create", "Created worker " + email + " (" + name + ")", req.ip);
    res.status(201).json({ ok: true, message: "Worker account created for " + name, worker, user });
  } catch (e) {
    console.error("Create worker failed:", e.message);
    res.status(500).json({ error: "Could not create the worker account" });
  }
});

app.patch("/api/superadmin/workers/:id", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const worker = db.prepare("SELECT * FROM collectors WHERE id = ?").get(targetId);
    if (!worker) return res.status(404).json({ error: "Worker not found" });
    const allowed = ["name", "email", "phone", "vehicle_number", "district", "availability", "is_active"];
    const updates = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    // SQLite cannot bind booleans; the edit form sends true/false.
    if (updates.is_active !== undefined) {
      updates.is_active = updates.is_active === true || updates.is_active === 1 || updates.is_active === "1" || updates.is_active === "true" ? 1 : 0;
    }
    // The worker's sign-in account is linked by email, so an email change
    // must move both records together and stay unique.
    let emailChange = null;
    if (updates.email !== undefined) {
      const newEmail = String(updates.email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
        return res.status(400).json({ error: "Please enter a valid email address" });
      }
      updates.email = newEmail;
      if (newEmail !== String(worker.email || "").toLowerCase()) {
        const taken =
          db.prepare("SELECT id FROM users WHERE lower(email) = ?").get(newEmail) ||
          db.prepare("SELECT id FROM collectors WHERE lower(email) = ? AND id != ?").get(newEmail, targetId);
        if (taken) return res.status(409).json({ error: "An account with this email already exists" });
        emailChange = { from: worker.email, to: newEmail };
      }
    }
    updates.updated_at = new Date().toISOString();
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.transaction(function () {
      db.prepare("UPDATE collectors SET " + setClause + " WHERE id = ?").run(...values);
      if (emailChange) {
        db.prepare("UPDATE users SET email = ? WHERE lower(email) = lower(?) AND role = 'collector'").run(emailChange.to, emailChange.from);
      }
      // Deactivating a worker signs their linked sign-in account out at once.
      if (updates.is_active === 0) revokeWorkerSessions(emailChange ? emailChange.to : worker.email);
    })();
    const updated = db.prepare("SELECT * FROM collectors WHERE id = ?").get(targetId);
    logActivity(
      req.user,
      "worker_update",
      "Updated worker " + targetId + " (" + (worker.name || worker.email) + ")",
      req.ip,
    );
    res.json({ ok: true, worker: updated });
  } catch (e) {
    console.error("Update worker failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Admin management ----------
app.get("/api/superadmin/admins", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { search, status, page = 1, limit = 20 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "role IN ('admin','superadmin')";
    const params = [];
    if (search) {
      where += " AND (name LIKE ? OR email LIKE ? OR phone LIKE ?)";
      const s = "%" + search + "%";
      params.push(s, s, s);
    }
    if (status === "active") where += " AND is_active = 1";
    else if (status === "inactive") where += " AND is_active = 0";

    const countRow = db.prepare("SELECT COUNT(*) AS c FROM users WHERE " + where).get(...params);
    const total = countRow.c;
    const admins = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE " +
          where +
          " ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);
    res.json({ admins, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("List admins failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Get single admin (superadmin)
app.get("/api/superadmin/admins/:id", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const admin = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ? AND role IN ('admin','superadmin')",
      )
      .get(targetId);
    if (!admin) return res.status(404).json({ error: "Admin not found" });
    res.json(admin);
  } catch (e) {
    console.error("Get admin failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/superadmin/admins", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const { email, name, phone, password, role = "admin", address, district } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      return res.status(409).json({ error: "Email already exists" });
    }
    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.default.hash(password, 10);
    const now = new Date().toISOString();
    const info = db
      .prepare(
        "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)",
      )
      .run(email, name || "", phone || "", role, address || "", district || "", passwordHash, now);
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(info.lastInsertRowid);
    logActivity(
      req.user,
      "admin_create",
      "Created administrator " + email + " (" + (name || "") + ")",
      req.ip,
    );
    res.json({ ok: true, user });
  } catch (e) {
    console.error("Create admin failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.patch("/api/superadmin/admins/:id", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const caller = req.user;
    const target = db
      .prepare("SELECT id, email, role FROM users WHERE id = ?")
      .get(targetId);
    if (!target) return res.status(404).json({ error: "Admin not found" });
    if (target.role !== "admin" && target.role !== "superadmin") {
      return res.status(400).json({ error: "Target is not an administrator" });
    }
    // Accept 1/0, "1"/"0" and true/false (the edit forms send booleans,
    // which SQLite cannot bind); everything else means inactive.
    if (req.body && req.body.is_active !== undefined) {
      const v = req.body.is_active;
      req.body.is_active = v === true || v === 1 || v === "1" || v === "true" ? 1 : 0;
    }
    if (targetId === caller.id && req.body.is_active === 0) {
      return res.status(400).json({ error: "Cannot deactivate your own account" });
    }
    if (targetId === caller.id && req.body.role && req.body.role !== target.role) {
      return res.status(400).json({ error: "Cannot change your own administrator role" });
    }
    const allowed = ["name", "email", "phone", "address", "district", "role", "is_active"];
    const updates = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.transaction(function () {
      db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...values);
      if (updates.is_active === 0) revokeUserSessions(targetId);
    })();
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    logActivity(
      req.user,
      "admin_update",
      "Updated administrator " + targetId,
      req.ip,
    );
    res.json({ ok: true, user });
  } catch (e) {
    console.error("Update admin failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Pickup management ----------
app.get("/api/superadmin/pickups", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { search, status, category, page = 1, limit = 20 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "1=1";
    const params = [];
    if (search) {
      where += " AND (id LIKE ? OR name LIKE ? OR phone LIKE ?)";
      const s = "%" + search + "%";
      params.push(s, s, s);
    }
    if (status) { where += " AND status = ?"; params.push(status); }
    if (category) { where += " AND waste_type = ?"; params.push(category); }

    const countRow = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE " + where).get(...params);
    const total = countRow.c;
    const pickups = db
      .prepare(
        "SELECT * FROM pickups WHERE " +
          where +
          " ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);
    res.json({ pickups, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("List pickups failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.patch("/api/superadmin/pickups/:id", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const targetId = req.params.id;
    const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(targetId);
    if (!row) return res.status(404).json({ error: "Pickup not found" });
    const previousStatus = row.status;
    const allowed = ["status", "assigned_collector_id", "pickup_date", "slot", "notes", "waste_type", "quantity", "pickup_address"];
    const updates = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    // The Super Admin may override the workflow, but only with real values:
    // a known status, and an existing, active worker when it changes.
    if (updates.status !== undefined) {
      updates.status = String(updates.status).trim();
      if (!KNOWN_PICKUP_STATUSES.includes(updates.status)) {
        return res.status(400).json({ error: "Unknown pickup status: " + updates.status });
      }
    }
    if (updates.assigned_collector_id !== undefined) {
      const raw = updates.assigned_collector_id;
      if (raw === null || String(raw).trim() === "") {
        updates.assigned_collector_id = null; // explicit unassign
      } else if (String(raw) !== String(row.assigned_collector_id || "")) {
        const collector = db.prepare("SELECT id, is_active FROM collectors WHERE id = ?").get(parseInt(raw, 10));
        if (!collector || String(collector.id) !== String(raw).trim()) {
          return res.status(404).json({ error: "Worker not found" });
        }
        if (!collector.is_active) {
          return res.status(400).json({ error: "This worker is inactive and cannot be assigned" });
        }
        updates.assigned_collector_id = String(collector.id);
      } else {
        updates.assigned_collector_id = String(raw);
      }
    }
    updates.updated_at = new Date().toISOString();
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.prepare("UPDATE pickups SET " + setClause + " WHERE id = ?").run(...values);

    if (updates.status && updates.status !== previousStatus) {
      db.prepare(
        "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        targetId,
        updates.status,
        new Date().toISOString(),
        targetId,
        previousStatus,
        updates.status,
        req.user.id,
        (req.body.remarks && String(req.body.remarks).trim().slice(0, 500)) || "Status updated by super admin",
        new Date().toISOString(),
      );
    }
    logActivity(
      req.user,
      "pickup_update",
      "Updated pickup " + targetId,
      req.ip,
    );
    res.json({ ok: true, id: targetId });
  } catch (e) {
    console.error("Update pickup failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.delete("/api/superadmin/pickups/:id", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const targetId = req.params.id;
    const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(targetId);
    if (!row) return res.status(404).json({ error: "Pickup not found" });
    db.prepare("DELETE FROM status_history WHERE request_id = ?").run(targetId);
    db.prepare("DELETE FROM pickups WHERE id = ?").run(targetId);
    logActivity(
      req.user,
      "pickup_delete",
      "Deleted pickup " + targetId,
      req.ip,
    );
    res.json({ ok: true, id: targetId, message: "Pickup deleted" });
  } catch (e) {
    console.error("Delete pickup failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Service area management ----------
app.get("/api/superadmin/areas", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const areas = db
      .prepare("SELECT * FROM service_areas ORDER BY name ASC")
      .all();
    res.json(areas);
  } catch (e) {
    console.error("List areas failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post("/api/superadmin/areas", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { name, district, description, is_active } = req.body || {};
    if (!name) return res.status(400).json({ error: "Area name is required" });
    const now = new Date().toISOString();
    const info = db
      .prepare(
        "INSERT INTO service_areas (name, district, description, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(name, district || "", description || "", is_active !== undefined ? (is_active ? 1 : 0) : 1, now, now);
    const area = db.prepare("SELECT * FROM service_areas WHERE id = ?").get(info.lastInsertRowid);
    logActivity(
      req.user,
      "area_create",
      "Created service area " + name,
      req.ip,
    );
    res.json({ ok: true, area });
  } catch (e) {
    console.error("Create area failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.patch("/api/superadmin/areas/:id", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const area = db.prepare("SELECT * FROM service_areas WHERE id = ?").get(targetId);
    if (!area) return res.status(404).json({ error: "Area not found" });
    const allowed = ["name", "district", "description", "is_active"];
    const updates = {};
    for (const field of allowed) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    updates.updated_at = new Date().toISOString();
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.prepare("UPDATE service_areas SET " + setClause + " WHERE id = ?").run(...values);
    const updated = db.prepare("SELECT * FROM service_areas WHERE id = ?").get(targetId);
    logActivity(
      req.user,
      "area_update",
      "Updated service area " + targetId,
      req.ip,
    );
    res.json({ ok: true, area: updated });
  } catch (e) {
    console.error("Update area failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.delete("/api/superadmin/areas/:id", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const targetId = parseInt(req.params.id, 10);
    const area = db.prepare("SELECT * FROM service_areas WHERE id = ?").get(targetId);
    if (!area) return res.status(404).json({ error: "Area not found" });
    db.prepare("DELETE FROM service_areas WHERE id = ?").run(targetId);
    logActivity(
      req.user,
      "area_delete",
      "Deleted service area " + targetId,
      req.ip,
    );
    res.json({ ok: true, id: targetId, message: "Area deleted" });
  } catch (e) {
    console.error("Delete area failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Reports & Analytics ----------
app.get("/api/superadmin/reports", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { range = "month" } = req.query || {};
    const now = new Date();
    let startDate;
    if (range === "year") {
      startDate = new Date(now.getFullYear(), 0, 1).toISOString().split("T")[0];
    } else {
      startDate = new Date(now.getFullYear(), now.getMonth() - 5, 1).toISOString().split("T")[0];
    }

    // Pickup status distribution
    const statusDist = db
      .prepare(
        "SELECT status, COUNT(*) AS c FROM pickups GROUP BY status",
      )
      .all();

    // Monthly pickup trends (last 6 months)
    const monthlyPickups = db
      .prepare(
        "SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS c FROM pickups WHERE created_at >= ? GROUP BY month ORDER BY month ASC",
      )
      .all(startDate);

    // Waste category distribution
    const wasteDist = db
      .prepare(
        "SELECT waste_type AS category, COUNT(*) AS c FROM pickups GROUP BY waste_type",
      )
      .all();

    // Revenue by category (completed/collected)
    const revenueByCategory = db
      .prepare(
        "SELECT waste_type AS category, COALESCE(SUM(price), 0) AS revenue, COUNT(*) AS count FROM pickups WHERE status IN ('completed','collected') GROUP BY waste_type",
      )
      .all();

    // Total revenue
    const totalRevenue = db
      .prepare("SELECT COALESCE(SUM(price), 0) AS c FROM pickups WHERE status IN ('completed','collected')")
      .get().c;

    // User registrations trend
    const monthlyUsers = db
      .prepare(
        "SELECT strftime('%Y-%m', created_at) AS month, COUNT(*) AS c FROM users WHERE created_at >= ? GROUP BY month ORDER BY month ASC",
      )
      .all(startDate);

    // Worker performance
    const workerPerformance = db
      .prepare(
        "SELECT c.id, c.name, COUNT(p.id) AS completed FROM collectors c LEFT JOIN pickups p ON p.assigned_collector_id = c.id AND p.status IN ('completed','collected') GROUP BY c.id ORDER BY completed DESC LIMIT 10",
      )
      .all();

    res.json({
      statusDist,
      monthlyPickups,
      wasteDist,
      revenueByCategory,
      totalRevenue,
      monthlyUsers,
      workerPerformance,
      range,
      startDate,
    });
  } catch (e) {
    console.error("Reports failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Activity logs ----------
app.get("/api/superadmin/activity", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const { search, type, page = 1, limit = 20 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "1=1";
    const params = [];
    if (search) {
      where += " AND (actor_name LIKE ? OR description LIKE ? OR activity_type LIKE ?)";
      const s = "%" + search + "%";
      params.push(s, s, s);
    }
    if (type) { where += " AND activity_type = ?"; params.push(type); }

    const countRow = db.prepare("SELECT COUNT(*) AS c FROM activity_logs WHERE " + where).get(...params);
    const total = countRow.c;
    const logs = db
      .prepare(
        "SELECT * FROM activity_logs WHERE " +
          where +
          " ORDER BY created_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);
    res.json({ logs, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("Activity logs failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- System settings ----------
app.get("/api/superadmin/settings", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const rows = db.prepare("SELECT * FROM system_settings ORDER BY key ASC").all();
    const settings = {};
    rows.forEach((r) => { settings[r.key] = r.value; });
    res.json({ settings, rows });
  } catch (e) {
    console.error("List settings failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.patch("/api/superadmin/settings", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const { settings } = req.body || {};
    if (!settings || typeof settings !== "object") {
      return res.status(400).json({ error: "Settings object is required" });
    }
    const now = new Date().toISOString();
    const update = db.prepare(
      "INSERT INTO system_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
    );
    for (const [key, value] of Object.entries(settings)) {
      update.run(key, String(value), now, req.user.id);
    }
    const rows = db.prepare("SELECT * FROM system_settings ORDER BY key ASC").all();
    const out = {};
    rows.forEach((r) => { out[r.key] = r.value; });
    res.json({ ok: true, settings: out, rows });
  } catch (e) {
    console.error("Update settings failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Super Admin profile ----------
app.get("/api/superadmin/profile", requireAuthOrDevBypass, requireSuperAdmin, function (req, res) {
  try {
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(req.user.id);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(user);
  } catch (e) {
    console.error("Profile failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

app.patch("/api/superadmin/profile", requireAuthOrDevBypass, requireSuperAdmin, async function (req, res) {
  try {
    const targetId = req.user.id;
    const allowed = ["name", "email", "phone", "address", "district", "password"];
    const updates = {};
    let passwordHash = null;
    for (const field of allowed) {
      if (req.body[field] !== undefined) {
        if (field === "password") {
          const bcrypt = await import("bcryptjs");
          passwordHash = await bcrypt.default.hash(req.body[field], 10);
          updates.password_hash = passwordHash;
        } else {
          updates[field] = req.body[field];
        }
      }
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...values);
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    res.json({ ok: true, user });
  } catch (e) {
    console.error("Update profile failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ---------- Worker API ----------

// Find the collectors row that belongs to a signed-in user. Collectors are
// linked to user accounts by email (the collectors table has no user_id).
function getCollectorForUser(user) {
  if (!user || !user.email) return null;
  return (
    db
      .prepare("SELECT * FROM collectors WHERE lower(email) = lower(?) ORDER BY id LIMIT 1")
      .get(user.email) || null
  );
}

function getCollectorIdForUser(user) {
  const collector = getCollectorForUser(user);
  return collector ? String(collector.id) : null;
}

// Resolves the worker for a request. Sends the error response and returns
// null when the caller may not use worker routes. `collector` is null for
// a worker-role account that has no collectors record yet (no assignments).
function resolveWorker(req, res) {
  const user = req.user;
  if (!user || !isCollector(user)) {
    res.status(403).json({ error: "Worker access required" });
    return null;
  }
  const collector = getCollectorForUser(user);
  if (collector && !collector.is_active) {
    res.status(403).json({ error: "Your worker account is inactive. Please contact the administrator." });
    return null;
  }
  return { user, collector, collectorId: collector ? String(collector.id) : null };
}

// Server local date (YYYY-MM-DD); pickup dates are stored as local dates.
function localDateStr(d) {
  d = d || new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

function parsePaging(query, defLimit) {
  const p = Math.max(1, parseInt(query.page, 10) || 1);
  const l = Math.max(1, Math.min(100, parseInt(query.limit, 10) || defLimit));
  return { p, l, offset: (p - 1) * l };
}

// Worker status workflow. This is the single source of truth for which
// status changes a worker may make; the dashboard only offers these.
const WORKER_PENDING_STATUSES = ["pending", "approved", "scheduled"];
const WORKER_IN_PROGRESS_STATUSES = ["in_progress", "en_route", "arrived", "collecting"];
const WORKER_HISTORY_STATUSES = ["completed", "collected", "unable_to_collect", "cancelled"];
const WORKER_TRANSITIONS = {
  pending: ["accepted", "unable_to_collect"],
  approved: ["accepted", "unable_to_collect"],
  scheduled: ["accepted", "unable_to_collect"],
  accepted: ["in_progress", "unable_to_collect"],
  in_progress: ["arrived", "completed", "unable_to_collect"],
  en_route: ["arrived", "completed", "unable_to_collect"],
  arrived: ["completed", "unable_to_collect"],
  collecting: ["completed", "unable_to_collect"],
};
const WORKER_ALL_STATUSES = [
  ...WORKER_PENDING_STATUSES,
  "accepted",
  ...WORKER_IN_PROGRESS_STATUSES,
  ...WORKER_HISTORY_STATUSES,
  "rejected",
];

function sqlList(list) {
  return list.map((s) => "'" + s + "'").join(", ");
}

// Worker stats endpoint (single aggregate query over the worker's assignments)
app.get("/api/worker/stats", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    const today = localDateStr();
    const empty = {
      totalAssigned: 0, pending: 0, scheduled: 0, accepted: 0, inProgress: 0,
      completedTotal: 0, completedToday: 0, unableToCollect: 0, todaysPickups: 0, date: today,
    };
    if (!w.collectorId) return res.json(empty);

    const row = db
      .prepare(
        "SELECT COUNT(*) AS totalAssigned," +
          " COALESCE(SUM(CASE WHEN status IN (" + sqlList(WORKER_PENDING_STATUSES) + ") THEN 1 ELSE 0 END), 0) AS pending," +
          " COALESCE(SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END), 0) AS scheduled," +
          " COALESCE(SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END), 0) AS accepted," +
          " COALESCE(SUM(CASE WHEN status IN (" + sqlList(WORKER_IN_PROGRESS_STATUSES) + ") THEN 1 ELSE 0 END), 0) AS inProgress," +
          " COALESCE(SUM(CASE WHEN status IN ('completed', 'collected') THEN 1 ELSE 0 END), 0) AS completedTotal," +
          " COALESCE(SUM(CASE WHEN status IN ('completed', 'collected') AND COALESCE(pickup_date, date) = ? THEN 1 ELSE 0 END), 0) AS completedToday," +
          " COALESCE(SUM(CASE WHEN status = 'unable_to_collect' THEN 1 ELSE 0 END), 0) AS unableToCollect," +
          " COALESCE(SUM(CASE WHEN COALESCE(pickup_date, date) = ? AND status NOT IN ('cancelled', 'rejected') THEN 1 ELSE 0 END), 0) AS todaysPickups" +
          " FROM pickups WHERE assigned_collector_id = ?",
      )
      .get(today, today, w.collectorId);

    res.json({ ...empty, ...row, date: today });
  } catch (e) {
    console.error("Worker stats failed:", e.message);
    res.status(500).json({ error: "Could not load worker statistics" });
  }
});

// Worker pickups endpoint (with pagination and filters)
app.get("/api/worker/pickups", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    const { p, l, offset } = parsePaging(req.query || {}, 10);
    if (!w.collectorId) return res.json({ pickups: [], total: 0, page: p, limit: l, pages: 0 });

    const { status, search, date } = req.query || {};
    let where = "assigned_collector_id = ?";
    const params = [w.collectorId];

    if (status) {
      if (!WORKER_ALL_STATUSES.includes(String(status))) {
        return res.status(400).json({ error: "Invalid status filter" });
      }
      where += " AND status = ?";
      params.push(String(status));
    }
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
        return res.status(400).json({ error: "Invalid date filter (use YYYY-MM-DD)" });
      }
      where += " AND COALESCE(pickup_date, date) = ?";
      params.push(String(date));
    }
    if (search) {
      where += " AND (id LIKE ? OR name LIKE ? OR phone LIKE ? OR COALESCE(pickup_address, address) LIKE ?)";
      const s = "%" + String(search).slice(0, 100) + "%";
      params.push(s, s, s, s);
    }

    const total = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE " + where).get(...params).c;
    const pickups = db
      .prepare("SELECT * FROM pickups WHERE " + where + " ORDER BY created_at DESC LIMIT ? OFFSET ?")
      .all(...params, l, offset)
      .map((row) => ({ ...row, allowed_transitions: WORKER_TRANSITIONS[row.status] || [] }));

    res.json({ pickups, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("Worker pickups failed:", e.message);
    res.status(500).json({ error: "Could not load pickups" });
  }
});

// Worker history endpoint (completed, collected, unable_to_collect, cancelled)
// Each row carries the outcome time and remarks from status_history.
app.get("/api/worker/history", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    const { p, l, offset } = parsePaging(req.query || {}, 10);
    if (!w.collectorId) return res.json({ pickups: [], total: 0, page: p, limit: l, pages: 0 });

    const { status, date } = req.query || {};
    let where = "p.assigned_collector_id = ? AND p.status IN (" + sqlList(WORKER_HISTORY_STATUSES) + ")";
    const params = [w.collectorId];

    if (status) {
      if (!WORKER_HISTORY_STATUSES.includes(String(status))) {
        return res.status(400).json({ error: "Invalid status filter" });
      }
      where += " AND p.status = ?";
      params.push(String(status));
    }
    if (date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
        return res.status(400).json({ error: "Invalid date filter (use YYYY-MM-DD)" });
      }
      where += " AND COALESCE(p.pickup_date, p.date) = ?";
      params.push(String(date));
    }

    const total = db.prepare("SELECT COUNT(*) AS c FROM pickups p WHERE " + where).get(...params).c;
    const pickups = db
      .prepare(
        "SELECT p.*," +
          " (SELECT h.updated_at FROM status_history h WHERE h.request_id = p.id AND h.new_status = p.status ORDER BY h.id DESC LIMIT 1) AS outcome_at," +
          " (SELECT h.remarks FROM status_history h WHERE h.request_id = p.id AND h.new_status = p.status ORDER BY h.id DESC LIMIT 1) AS outcome_remarks" +
          " FROM pickups p WHERE " + where +
          " ORDER BY p.updated_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);

    res.json({ pickups, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("Worker history failed:", e.message);
    res.status(500).json({ error: "Could not load pickup history" });
  }
});

// Worker profile endpoint (collectors record; never includes password data)
app.get("/api/worker/profile", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    if (!w.collector) {
      // Worker-role account without a collectors record: show account data only.
      return res.json({
        id: null,
        user_id: w.user.id,
        name: w.user.name,
        email: w.user.email,
        phone: w.user.phone,
        district: w.user.district,
        vehicle_number: null,
        availability: null,
        is_active: w.user.is_active,
        created_at: w.user.created_at,
        editable: false,
      });
    }
    res.json({ ...w.collector, user_id: w.user.id, editable: true });
  } catch (e) {
    console.error("Worker profile failed:", e.message);
    res.status(500).json({ error: "Could not load worker profile" });
  }
});

// Update worker profile (name, phone, vehicle, availability)
app.patch("/api/worker/profile", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    if (!w.collector) return res.status(404).json({ error: "Worker profile not found" });

    const body = req.body || {};
    const updates = {};
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (name.length < 2 || name.length > 100) {
        return res.status(400).json({ error: "Name must be between 2 and 100 characters" });
      }
      updates.name = name;
    }
    if (body.phone !== undefined) {
      const phone = String(body.phone).trim();
      if (phone && !/^\+?[0-9][0-9 -]{6,18}$/.test(phone)) {
        return res.status(400).json({ error: "Please enter a valid phone number" });
      }
      updates.phone = phone;
    }
    if (body.vehicle_number !== undefined) {
      const vehicle = String(body.vehicle_number).trim().toUpperCase();
      if (vehicle && !/^[A-Z0-9 -]{2,20}$/.test(vehicle)) {
        return res.status(400).json({ error: "Please enter a valid vehicle number" });
      }
      updates.vehicle_number = vehicle;
    }
    if (body.availability !== undefined) {
      if (!["available", "busy", "offline"].includes(body.availability)) {
        return res.status(400).json({ error: "Invalid availability value" });
      }
      updates.availability = body.availability;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    updates.updated_at = new Date().toISOString();

    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    db.transaction(function () {
      db.prepare("UPDATE collectors SET " + setClause + " WHERE id = ?").run(...Object.values(updates), w.collector.id);
      // Keep the sign-in account's name/phone in step with the worker record.
      if (updates.name !== undefined) db.prepare("UPDATE users SET name = ? WHERE id = ?").run(updates.name, w.user.id);
      if (updates.phone !== undefined) db.prepare("UPDATE users SET phone = ? WHERE id = ?").run(updates.phone, w.user.id);
    })();

    const updated = db.prepare("SELECT * FROM collectors WHERE id = ?").get(w.collector.id);
    res.json({ ok: true, worker: { ...updated, user_id: w.user.id, editable: true } });
  } catch (e) {
    console.error("Update worker profile failed:", e.message);
    res.status(500).json({ error: "Could not update worker profile" });
  }
});

// Update worker availability only
app.patch("/api/worker/availability", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    if (!w.collector) return res.status(404).json({ error: "Worker profile not found" });

    const { availability } = req.body || {};
    if (!availability || !["available", "busy", "offline"].includes(availability)) {
      return res.status(400).json({ error: "Invalid availability value" });
    }
    db.prepare("UPDATE collectors SET availability = ?, updated_at = ? WHERE id = ?").run(
      availability,
      new Date().toISOString(),
      w.collector.id,
    );
    const updated = db.prepare("SELECT * FROM collectors WHERE id = ?").get(w.collector.id);
    res.json({ ok: true, worker: updated });
  } catch (e) {
    console.error("Update availability failed:", e.message);
    res.status(500).json({ error: "Could not update availability" });
  }
});

// Worker pickup status update endpoint. Enforces ownership and the
// WORKER_TRANSITIONS workflow; the update and its history entry are written
// in one transaction, guarded against concurrent/double submissions.
app.patch("/api/worker/pickups/:id", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const w = resolveWorker(req, res);
    if (!w) return;
    if (!w.collectorId) return res.status(404).json({ error: "Pickup not found or not assigned to you" });

    const pickupId = String(req.params.id || "");
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(pickupId)) {
      return res.status(400).json({ error: "Invalid pickup ID" });
    }
    const body = req.body || {};
    const status = typeof body.status === "string" ? body.status : "";
    const remarks = typeof body.remarks === "string" ? body.remarks.trim() : "";

    if (!status) return res.status(400).json({ error: "Status is required" });
    if (remarks.length > 500) return res.status(400).json({ error: "Remarks must be 500 characters or fewer" });
    if (status === "unable_to_collect" && remarks.length < 3) {
      return res.status(400).json({ error: "Please give a reason why the pickup could not be collected" });
    }

    // Ownership check: only pickups assigned to this worker are visible here.
    const pickup = db
      .prepare("SELECT * FROM pickups WHERE id = ? AND assigned_collector_id = ?")
      .get(pickupId, w.collectorId);
    if (!pickup) return res.status(404).json({ error: "Pickup not found or not assigned to you" });

    const allowed = WORKER_TRANSITIONS[pickup.status] || [];
    if (!allowed.includes(status)) {
      return res.status(409).json({
        error: "Cannot change a pickup from \"" + pickup.status + "\" to \"" + status + "\"",
        status: pickup.status,
        allowed_transitions: allowed,
      });
    }

    const now = new Date().toISOString();
    const actor = w.user.name || w.user.email || "Worker";
    const changed = db.transaction(function () {
      const result = db
        .prepare("UPDATE pickups SET status = ?, updated_at = ? WHERE id = ? AND assigned_collector_id = ? AND status = ?")
        .run(status, now, pickupId, w.collectorId, pickup.status);
      if (result.changes !== 1) return false;
      db.prepare(
        "INSERT INTO status_history (pickup_id, request_id, status, previous_status, new_status, updated_by, remarks, updated_at, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(pickupId, pickupId, status, pickup.status, status, actor, remarks, now, now, actor);
      return true;
    })();

    if (!changed) {
      return res.status(409).json({ error: "This pickup was updated by someone else. Please reload and try again." });
    }

    logActivity(w.user, "pickup_status", "Worker set pickup " + pickupId + " from " + pickup.status + " to " + status, req.ip);
    const updated = db.prepare("SELECT * FROM pickups WHERE id = ?").get(pickupId);
    res.json({ ok: true, pickup: { ...updated, allowed_transitions: WORKER_TRANSITIONS[status] || [] } });
  } catch (e) {
    console.error("Worker pickup update failed:", e.message);
    res.status(500).json({ error: "Could not update the pickup" });
  }
});

// Remove expired / unusable sessions now and hourly (sessions table only).
startSessionCleanup();

app.listen(PORT, function () {
  console.log("Clean Calicut backend running at http://localhost:" + PORT);
  console.log("Database:", process.env.DB_PATH || "./data/wastepickup.db");
  console.log(
    "Email transport:",
    useMaildev
      ? "MailDev (" +
          (process.env.MAILDEV_SMTP_HOST || "127.0.0.1") +
          ":" +
          (process.env.MAILDEV_SMTP_PORT || 1025) +
          ")"
      : process.env.EMAIL_USER || "NOT FOUND - check .env",
  );

  transporter.verify(function (error) {
    if (error) {
      console.log("Email login FAILED:", error.message);
    } else {
      console.log("Email login OK");
    }
  });
});
