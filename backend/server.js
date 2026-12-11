// server.js — Clean Calicut backend (Express + SQLite)
// Firebase Authentication removed; all auth is session-based via SQLite.
import "dotenv/config";
import crypto from "crypto";
import express from "express";
import cors from "cors";
import nodemailer from "nodemailer";
import db from "./db.js";
import { requireAuth, requireAuthOrDevBypass, requireWorkerAuthOrDevBypass, createSession, deleteSession, requireSuperAdmin } from "./auth.js";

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
        role || "user",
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
    if (!isAdmin(caller) && caller.id !== targetId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const allowedFields = [
      "name",
      "email",
      "phone",
      "address",
      "district",
      "role",
      "is_active",
      "password",
    ];
    const updates = {};
    let passwordHash = null;
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        if (field === "password") {
          const bcrypt = await import("bcryptjs");
          passwordHash = bcrypt.default.hashSync(req.body[field], 10);
          updates.password_hash = passwordHash;
        } else {
          updates[field] = req.body[field];
        }
      }
    }
    if (!isAdminFlag) {
      delete updates.role;
      delete updates.is_active;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No fields to update" });
    }
    const setClause = Object.keys(updates)
      .map((f) => f + " = ?")
      .join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(
      ...values,
    );
    const user = db
      .prepare(
        "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?",
      )
      .get(targetId);
    res.json({ ok: true, user });
  } catch (e) {
    console.error("Update user failed:", e.message);
    res.status(500).json({ error: e.message });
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
  const id = "CD" + Date.now().toString().slice(-6);
  const price = Number(b.price) || 0;
  const now = new Date().toISOString();
  const wasteType = b.waste_type || b.service || "";
  const quantity = b.quantity || "1";
  const pickupAddress = b.pickup_address || b.address || "";
  const district = b.district || b.area || "";

  db.prepare(
    `INSERT INTO pickups
      (id, user_id, service, price, waste_type, quantity, pickup_address, district, pickup_date, date, slot, status, name, phone, email, address, area, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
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
  ).run(id, now, id, user.id, now);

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
    rows = db
      .prepare(
        "SELECT * FROM pickups WHERE assigned_collector_id = ? ORDER BY created_at DESC",
      )
      .all(user.id);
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

// Update pickup request
app.patch("/api/pickups/:id", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = user.role === "admin" || user.role === "superadmin";
  const isCollectorFlag = user.role === "collector" || user.role === "admin" || user.role === "superadmin";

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

  const allowedFields = [
    "waste_type",
    "quantity",
    "pickup_address",
    "district",
    "pickup_date",
    "notes",
    "status",
  ];
  const updates = {};
  let previousStatus = row.status;

  for (const field of allowedFields) {
    if (req.body[field] !== undefined) {
      if (field === "status") previousStatus = row.status;
      updates[field] = req.body[field];
    }
  }

  if (!isAdminFlag && !isCollectorFlag) {
    delete updates.status;
  }
  if (!isAdminFlag) {
    delete updates.assigned_collector_id;
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: "No fields to update" });
  }

  updates.updated_at = new Date().toISOString();
  const setClause = Object.keys(updates)
    .map((f) => f + " = ?")
    .join(", ");
  const values = Object.values(updates);
  values.push(req.params.id);
  db.prepare("UPDATE pickups SET " + setClause + " WHERE id = ?").run(
    ...values,
  );

  if (updates.status && updates.status !== previousStatus) {
    db.prepare(
      "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(
      req.params.id,
      updates.status,
      new Date().toISOString(),
      req.params.id,
      previousStatus,
      updates.status,
      user.id,
      req.body.remarks || "Status updated",
      new Date().toISOString(),
    );
  }

  res.json({ ok: true, id: req.params.id });
});

// Cancel pickup request
app.patch("/api/pickups/:id/cancel", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = user.role === "admin";

  const row = db
    .prepare("SELECT * FROM pickups WHERE id = ?")
    .get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (row.user_id !== user.id && !isAdminFlag) {
    return res.status(403).json({ error: "Forbidden" });
  }

  if (row.status === "collected" || row.status === "cancelled") {
    return res.status(400).json({ error: "Cannot cancel this pickup" });
  }

  db.prepare(
    "UPDATE pickups SET status = 'cancelled', updated_at = ? WHERE id = ?",
  ).run(new Date().toISOString(), req.params.id);

  db.prepare(
    "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'cancelled', ?, ?, ?, 'cancelled', ?, 'Pickup cancelled', ?)",
  ).run(
    req.params.id,
    new Date().toISOString(),
    req.params.id,
    row.status,
    user.id,
    new Date().toISOString(),
  );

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
  if (!isAdmin(caller) && caller.role !== "collector") {
    return res.status(403).json({ error: "Forbidden" });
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

    const previousStatus = row.status;
    const now = new Date().toISOString();

    db.prepare(
      "UPDATE pickups SET assigned_collector_id = ?, status = 'scheduled', updated_at = ? WHERE id = ?",
    ).run(collector_id, now, req.params.id);

    if (previousStatus !== "scheduled") {
      db.prepare(
        "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'scheduled', ?, ?, ?, 'scheduled', ?, 'Collector assigned', ?)",
      ).run(req.params.id, now, req.params.id, previousStatus, caller.id, now);
    }

    res.json({
      ok: true,
      id: req.params.id,
      collector_id,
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
    db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...values);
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
    updates.updated_at = new Date().toISOString();
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.prepare("UPDATE collectors SET " + setClause + " WHERE id = ?").run(...values);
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
    db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...values);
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
        "Status updated by super admin",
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

// Helper to get collector ID for a user
function getCollectorIdForUser(user) {
  // Try to find collector by email first
  const collector = db.prepare("SELECT id FROM collectors WHERE email = ?").get(user.email);
  if (collector) return String(collector.id);
  // Fallback: try by user_id if column exists
  const collectorByUserId = db.prepare("SELECT id FROM collectors WHERE user_id = ?").get(user.id);
  if (collectorByUserId) return String(collectorByUserId.id);
  return null;
}

// Worker stats endpoint
app.get("/api/worker/stats", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    if (!collectorId) {
      return res.json({
        totalAssigned: 0,
        todaysPickups: 0,
        pending: 0,
        scheduled: 0,
        inProgress: 0,
        completedToday: 0,
        unableToCollect: 0,
      });
    }

    const today = new Date().toISOString().split("T")[0];

    const totalAssigned = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ?")
      .get(collectorId).c;

    const todaysPickups = db
      .prepare(
        "SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ? AND (pickup_date = ? OR date = ?)"
      )
      .get(collectorId, today, today).c;

    const pending = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ? AND status = 'pending'")
      .get(collectorId).c;

    const scheduled = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ? AND status = 'scheduled'")
      .get(collectorId).c;

    const inProgress = db
      .prepare(
        "SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ? AND status IN ('in_progress', 'en_route', 'arrived', 'collecting')"
      )
      .get(collectorId).c;

    const completedToday = db
      .prepare(
        "SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ? AND status IN ('completed', 'collected') AND (pickup_date = ? OR date = ?)"
      )
      .get(collectorId, today, today).c;

    const unableToCollect = db
      .prepare("SELECT COUNT(*) AS c FROM pickups WHERE assigned_collector_id = ? AND status = 'unable_to_collect'")
      .get(collectorId).c;

    res.json({
      totalAssigned,
      todaysPickups,
      pending,
      scheduled,
      inProgress,
      completedToday,
      unableToCollect,
    });
  } catch (e) {
    console.error("Worker stats failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Worker pickups endpoint (with pagination and filters)
app.get("/api/worker/pickups", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    if (!collectorId) {
      return res.json({ pickups: [], total: 0, page: 1, limit: 10, pages: 0 });
    }

    const { status, search, page = 1, limit = 10 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "assigned_collector_id = ?";
    const params = [collectorId];

    if (status) {
      where += " AND status = ?";
      params.push(status);
    }
    if (search) {
      where += " AND (id LIKE ? OR name LIKE ? OR phone LIKE ?)";
      const s = "%" + search + "%";
      params.push(s, s, s);
    }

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
    console.error("Worker pickups failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Worker history endpoint (completed, collected, unable_to_collect, cancelled)
app.get("/api/worker/history", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    if (!collectorId) {
      return res.json({ pickups: [], total: 0, page: 1, limit: 10, pages: 0 });
    }

    const { status, date, page = 1, limit = 10 } = req.query || {};
    const p = Math.max(1, parseInt(page, 10));
    const l = Math.max(1, Math.min(100, parseInt(limit, 10)));
    const offset = (p - 1) * l;

    let where = "assigned_collector_id = ? AND status IN ('completed', 'collected', 'unable_to_collect', 'cancelled')";
    const params = [collectorId];

    if (status) {
      where += " AND status = ?";
      params.push(status);
    }
    if (date) {
      where += " AND (pickup_date = ? OR date = ?)";
      params.push(date, date);
    }

    const countRow = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE " + where).get(...params);
    const total = countRow.c;

    const pickups = db
      .prepare(
        "SELECT * FROM pickups WHERE " +
          where +
          " ORDER BY updated_at DESC LIMIT ? OFFSET ?",
      )
      .all(...params, l, offset);

    res.json({ pickups, total, page: p, limit: l, pages: Math.ceil(total / l) });
  } catch (e) {
    console.error("Worker history failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Worker profile endpoint
app.get("/api/worker/profile", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    let worker = null;
    if (collectorId) {
      worker = db.prepare("SELECT * FROM collectors WHERE id = ?").get(collectorId);
    }
    if (!worker) {
      // If no collector record, return user info with defaults
      return res.json({
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        district: user.district,
        vehicle_number: "",
        availability: "available",
        is_active: user.is_active,
        created_at: user.created_at,
      });
    }
    res.json(worker);
  } catch (e) {
    console.error("Worker profile failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Update worker profile (availability, vehicle, etc.)
app.patch("/api/worker/profile", requireWorkerAuthOrDevBypass, async function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    if (!collectorId) {
      return res.status(404).json({ error: "Worker profile not found" });
    }

    const worker = db.prepare("SELECT * FROM collectors WHERE id = ?").get(collectorId);
    if (!worker) {
      return res.status(404).json({ error: "Worker profile not found" });
    }

    const allowed = ["name", "phone", "vehicle_number", "availability"];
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
    values.push(collectorId);
    db.prepare("UPDATE collectors SET " + setClause + " WHERE id = ?").run(...values);

    const updated = db.prepare("SELECT * FROM collectors WHERE id = ?").get(collectorId);
    res.json({ ok: true, worker: updated });
  } catch (e) {
    console.error("Update worker profile failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Update worker availability only
app.patch("/api/worker/availability", requireWorkerAuthOrDevBypass, function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    if (!collectorId) {
      return res.status(404).json({ error: "Worker profile not found" });
    }

    const { availability } = req.body || {};
    if (!availability || !["available", "busy", "offline"].includes(availability)) {
      return res.status(400).json({ error: "Invalid availability value" });
    }

    const worker = db.prepare("SELECT * FROM collectors WHERE id = ?").get(collectorId);
    if (!worker) {
      return res.status(404).json({ error: "Worker profile not found" });
    }

    db.prepare("UPDATE collectors SET availability = ?, updated_at = ? WHERE id = ?").run(
      availability,
      new Date().toISOString(),
      collectorId
    );

    const updated = db.prepare("SELECT * FROM collectors WHERE id = ?").get(collectorId);
    res.json({ ok: true, worker: updated });
  } catch (e) {
    console.error("Update availability failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// Worker pickup status update endpoint
app.patch("/api/worker/pickups/:id", requireWorkerAuthOrDevBypass, async function (req, res) {
  try {
    const user = req.user;
    if (!isCollector(user)) {
      return res.status(403).json({ error: "Worker access required" });
    }

    const collectorId = getCollectorIdForUser(user);
    if (!collectorId) {
      return res.status(404).json({ error: "Worker profile not found" });
    }

    const pickupId = req.params.id;
    const { status, remarks } = req.body || {};

    if (!status) {
      return res.status(400).json({ error: "Status is required" });
    }

    const validStatuses = [
      "pending", "approved", "scheduled", "in_progress", "en_route",
      "arrived", "collecting", "collected", "completed", "cancelled",
      "rejected", "unable_to_collect"
    ];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({ error: "Invalid status value" });
    }

    // Verify this pickup is assigned to this worker
    const pickup = db.prepare("SELECT * FROM pickups WHERE id = ? AND assigned_collector_id = ?").get(pickupId, collectorId);
    if (!pickup) {
      return res.status(404).json({ error: "Pickup not found or not assigned to you" });
    }

    const previousStatus = pickup.status;
    const now = new Date().toISOString();

    // Update pickup status
    db.prepare("UPDATE pickups SET status = ?, updated_at = ? WHERE id = ?").run(status, now, pickupId);

    // Add to status history (include all NOT NULL columns)
    db.prepare(
      "INSERT INTO status_history (pickup_id, request_id, status, previous_status, new_status, updated_by, remarks, updated_at, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(pickupId, pickupId, status, previousStatus, status, user.name || "Worker", remarks || "", now, now, user.name || "Worker");

    res.json({ ok: true, pickup: { ...pickup, status, updated_at: now } });
  } catch (e) {
    console.error("Worker pickup update failed:", e.message);
    res.status(500).json({ error: e.message });
  }
});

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
