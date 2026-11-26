// server.js — Clean Calicut backend (Express + SQLite)
// Firebase Authentication removed; all auth is session-based via SQLite.
import "dotenv/config";
import crypto from "crypto";
import express from "express";
import cors from "cors";
import nodemailer from "nodemailer";
import db from "./db.js";
import {
  requireAuth,
  createSession,
  deleteSession,
} from "./auth.js";

const app = express();
app.use(cors({ origin: process.env.CORS_ORIGIN || "*" }));
app.use(express.json());

const PORT = process.env.PORT || 3000;

// ---------- Email sender (Gmail via .env) ----------
const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST || "smtp.gmail.com",
  port: parseInt(process.env.EMAIL_PORT) || 587,
  secure: false, // STARTTLS on port 587
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASSWORD,
  },
});

async function sendEmail(to, subject, text) {
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASSWORD) {
    console.log("Email not configured; skipping:", subject);
    return;
  }
  await transporter.sendMail({
    from: '"Clean Calicut" <' + process.env.EMAIL_USER + ">",
    to: to,
    subject: subject,
    text: text,
  });
}

async function sendConfirmationEmail(b) {
  if (!b.email) return;
  const when = b.date.split("-").reverse().join("/") + ", " + b.slot;
  await sendEmail(
    b.email,
    "Pickup booked - ID " + b.id,
    "Hello " + b.name + ",\n\nYour waste pickup is booked.\n\n" +
      "Booking ID: " + b.id + "\nService: " + b.service + " (Rs. " + b.price + ")\n" +
      "Pickup: " + when + "\nAddress: " + b.address + ", " + b.area + "\n\n" +
      "Keep your booking ID to track your pickup.\n\nClean Calicut"
  );
}

// ---------- Helpers ----------
function isAdmin(user) {
  return user.role === "admin";
}

function isCollector(user) {
  return user.role === "collector" || user.role === "admin";
}

function allowedStatuses() {
  return ["pending", "approved", "rejected", "scheduled", "collected", "completed", "cancelled"];
}

// ---------- Auth routes ----------

// Health check
app.get("/api/health", function (req, res) {
  res.json({ ok: true, time: new Date().toISOString() });
});

// User registration (local, SQLite-based)
app.post("/api/auth/register", async function (req, res) {
  try {
    const { name, email, phone, password, role, address, district } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      return res.status(409).json({ error: "Email already registered" });
    }
    const isDev = process.env.NODE_ENV === "development" || process.env.DEV_SKIP_EMAIL_VERIFICATION === "true";
    const isActive = isDev ? 1 : 0;

    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.default.hash(password, 10);
    // Always assign "user" role on registration — never trust client-supplied role
    const userRole = "user";

    const info = db.prepare(
      "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(email, name || "", phone || "", userRole, address || "", district || "", passwordHash, isActive, new Date().toISOString());
    const userId = info.lastInsertRowid;

    let verifyToken = null;
    let requiresVerification = !isDev;

    if (requiresVerification) {
      // Create email verification token
      verifyToken = crypto.randomBytes(32).toString("hex");
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
      db.prepare(
        "INSERT INTO password_reset_tokens (user_id, token, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)"
      ).run(userId, verifyToken, expiresAt.toISOString(), new Date().toISOString());

      // Send verification email
      const verifyUrl =
        (process.env.FRONTEND_URL || "http://localhost:8000") +
        "/verify-email.html?token=" + verifyToken;
      try {
        await sendEmail(
          email,
          "Verify your email - Clean Calicut",
          "Hello " + (name || "") + ",\\n\\nPlease verify your email address by clicking the link below:\\n" +
            verifyUrl + "\\n\\nThis link expires in 24 hours.\\n\\nClean Calicut"
        );
      } catch (e) {
        console.error("Verification email could not be sent.");
      }
    }

    const user = db.prepare(
      "SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?"
    ).get(userId);

    if (isDev) {
      // Auto-login in development mode
      const { createSession } = await import("./auth.js");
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
    const user = db.prepare("SELECT id, email, role FROM users WHERE email = ?").get(email);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    if (user.role === "admin") {
      return res.json({ ok: true, message: "User is already an admin", user: { id: user.id, email: user.email, role: user.role } });
    }
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    res.json({ ok: true, message: "User promoted to admin", user: { id: user.id, email: user.email, role: "admin" } });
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
    const valid = await bcrypt.default.compare(password, user.password_hash || "");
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
    const user = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email);
    if (!user) {
      // Don't reveal whether email exists
      return res.json({ ok: true, message: "If the email exists, a reset link has been sent." });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 1 * 60 * 60 * 1000); // 1 hour
    db.prepare(
      "INSERT INTO password_reset_tokens (user_id, token, expires_at, used, created_at) VALUES (?, ?, ?, 0, ?)"
    ).run(user.id, resetToken, expiresAt.toISOString(), new Date().toISOString());

    const resetUrl =
      (process.env.FRONTEND_URL || "http://localhost:8000") +
      "/reset-password.html?token=" + resetToken;
    try {
      await sendEmail(
        email,
        "Reset your password - Clean Calicut",
        "You requested a password reset. Click the link below to set a new password:\n" +
          resetUrl + "\n\nThis link expires in 1 hour.\n\nClean Calicut"
      );
    } catch (e) {
      console.log("Password reset email could not be sent.");
    }

    res.json({ ok: true, message: "If the email exists, a reset link has been sent." });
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
      return res.status(400).json({ error: "Password must be at least 8 characters" });
    }

    const row = db.prepare("SELECT * FROM password_reset_tokens WHERE token = ? AND used = 0").get(token);
    if (!row) {
      return res.status(400).json({ error: "Invalid or already used reset token" });
    }
    if (new Date(row.expires_at) < new Date()) {
      return res.status(400).json({ error: "Reset token has expired" });
    }

    const bcrypt = await import("bcryptjs");
    const passwordHash = await bcrypt.default.hash(password, 10);

    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(passwordHash, row.user_id);
    db.prepare("UPDATE password_reset_tokens SET used = 1 WHERE id = ?").run(row.id);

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

    const row = db.prepare("SELECT * FROM password_reset_tokens WHERE token = ? AND used = 0").get(token);
    if (!row) {
      return res.status(400).json({ error: "Invalid or already used verification token" });
    }
    if (new Date(row.expires_at) < new Date()) {
      return res.status(400).json({ error: "Verification token has expired" });
    }

    db.prepare("UPDATE users SET is_active = 1 WHERE id = ?").run(row.user_id);
    db.prepare("UPDATE password_reset_tokens SET used = 1 WHERE id = ?").run(row.id);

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
    const { email, name, phone, role, address, district, password } = req.body || {};
    if (!email) {
      return res.status(400).json({ error: "email is required" });
    }
    if (caller.role !== "admin" && caller.email !== email) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
    if (existing) {
      return res.status(409).json({ error: "Email already exists" });
    }
    let passwordHash = null;
    if (password) {
        const bcrypt = await import("bcryptjs");
        passwordHash = bcrypt.default.hashSync(password, 10);
    }
    const info = db.prepare(
      "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)"
    ).run(email, name || "", phone || "", role || "user", address || "", district || "", passwordHash, new Date().toISOString());
    const user = db.prepare("SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?").get(info.lastInsertRowid);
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
    const user = db.prepare("SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?").get(targetId);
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
    if (caller.role !== "admin" && caller.id !== targetId) {
      return res.status(403).json({ error: "Forbidden" });
    }
    const allowedFields = ["name", "email", "phone", "address", "district", "role", "is_active", "password"];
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
    const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
    const values = Object.values(updates);
    values.push(targetId);
    db.prepare("UPDATE users SET " + setClause + " WHERE id = ?").run(...values);
    const user = db.prepare("SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users WHERE id = ?").get(targetId);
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
    if (caller.role !== "admin") return res.status(403).json({ error: "Admin only" });
    const users = db.prepare("SELECT id, email, name, phone, role, address, district, is_active, created_at FROM users ORDER BY created_at DESC").all();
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
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, user.id, wasteType, price, wasteType, quantity, pickupAddress, district, b.pickup_date, b.pickup_date, b.slot || "",
    b.name, b.phone, b.email || "", b.address, b.area || "", b.notes || "", now, now
  );

  db.prepare(
    "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'pending', ?, ?, NULL, 'pending', ?, 'Pickup request created', ?)"
  ).run(id, now, id, user.id, now);

  const booking = { id, waste_type: wasteType, quantity, pickup_address: pickupAddress, district, pickup_date: b.pickup_date, status: "pending", name: b.name, phone: b.phone, email: b.email, address: b.address, area: b.area, date: b.date, slot: b.slot, notes: b.notes };

  let emailSent = false;
  let emailError = "";
  if (booking.email) {
    try {
      await sendConfirmationEmail(booking);
      emailSent = true;
    } catch (e) {
      emailSent = false;
      console.log("Pickup confirmation email could not be sent.");
    }
  }

  res.json({ booking, emailSent, emailError });
});

// List pickups (user sees own; admin sees all; collector sees assigned)
app.get("/api/pickups", requireAuth, function (req, res) {
  const user = req.user;
  let rows;
  if (user.role === "admin") {
    rows = db.prepare("SELECT * FROM pickups ORDER BY created_at DESC").all();
  } else if (user.role === "collector") {
    rows = db.prepare("SELECT * FROM pickups WHERE assigned_collector_id = ? ORDER BY created_at DESC").all(user.id);
  } else {
    rows = db.prepare("SELECT * FROM pickups WHERE user_id = ? ORDER BY created_at DESC").all(user.id);
  }
  res.json(rows);
});

// Get one pickup
app.get("/api/pickups/:id", requireAuth, function (req, res) {
  const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });
  const user = req.user;
  if (user.role !== "admin" && row.user_id !== user.id && row.assigned_collector_id !== user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }
  res.json(row);
});

// Update pickup request
app.patch("/api/pickups/:id", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = user.role === "admin";
  const isCollectorFlag = user.role === "collector" || user.role === "admin";

  const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (row.user_id !== user.id && !isAdminFlag && row.assigned_collector_id !== user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const allowedFields = ["waste_type", "quantity", "pickup_address", "district", "pickup_date", "notes", "status"];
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
  const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
  const values = Object.values(updates);
  values.push(req.params.id);
  db.prepare("UPDATE pickups SET " + setClause + " WHERE id = ?").run(...values);

  if (updates.status && updates.status !== previousStatus) {
    db.prepare(
      "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(req.params.id, updates.status, new Date().toISOString(), req.params.id, previousStatus, updates.status, user.id, req.body.remarks || "Status updated", new Date().toISOString());
  }

  res.json({ ok: true, id: req.params.id });
});

// Cancel pickup request
app.patch("/api/pickups/:id/cancel", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = user.role === "admin";

  const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (row.user_id !== user.id && !isAdminFlag) {
    return res.status(403).json({ error: "Forbidden" });
  }

  if (row.status === "collected" || row.status === "cancelled") {
    return res.status(400).json({ error: "Cannot cancel this pickup" });
  }

  db.prepare("UPDATE pickups SET status = 'cancelled', updated_at = ? WHERE id = ?").run(new Date().toISOString(), req.params.id);

  db.prepare(
    "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'cancelled', ?, ?, ?, 'cancelled', ?, 'Pickup cancelled', ?)"
  ).run(req.params.id, new Date().toISOString(), req.params.id, row.status, user.id, new Date().toISOString());

  res.json({ ok: true, id: req.params.id, status: "cancelled" });
});

// Delete pickup request (admin only)
app.delete("/api/pickups/:id", requireAuth, function (req, res) {
  const caller = req.user;
  if (caller.role !== "admin") {
    return res.status(403).json({ error: "Admin only" });
  }

  const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(req.params.id);
  if (!row) {
    return res.status(404).json({ error: "Pickup not found" });
  }

  // Delete status history first (foreign key)
  db.prepare("DELETE FROM status_history WHERE request_id = ?").run(req.params.id);
  // Delete the pickup
  db.prepare("DELETE FROM pickups WHERE id = ?").run(req.params.id);

  res.json({ ok: true, id: req.params.id, message: "Pickup deleted successfully" });
});

// Create collector
app.post("/api/collectors", requireAuth, function (req, res) {
  const caller = req.user;
  if (caller.role !== "admin" && caller.role !== "collector") {
    return res.status(403).json({ error: "Forbidden" });
  }

  const { name, email, phone, vehicle_number, district, availability, is_active } = req.body || {};
  if (!name || !email) {
    return res.status(400).json({ error: "name and email are required" });
  }

  const now = new Date().toISOString();
  const info = db.prepare(
    "INSERT INTO collectors (name, email, phone, vehicle_number, district, availability, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run(name, email, phone || "", vehicle_number || "", district || "", availability || "available", is_active !== undefined ? (is_active ? 1 : 0) : 1, now, now);

  const collector = db.prepare("SELECT * FROM collectors WHERE id = ?").get(info.lastInsertRowid);
  res.json({ ok: true, collector });
});

// List collectors
app.get("/api/collectors", requireAuth, function (req, res) {
  const caller = req.user;
  if (caller.role !== "admin" && caller.role !== "collector") {
    return res.status(403).json({ error: "Forbidden" });
  }
  const collectors = db.prepare("SELECT * FROM collectors ORDER BY created_at DESC").all();
  res.json(collectors);
});

// Assign collector to pickup request (admin only)
app.patch("/api/pickups/:id/assign_collector", requireAuth, function (req, res) {
  const caller = req.user;
  if (caller.role !== "admin") return res.status(403).json({ error: "Admin only" });

  const { collector_id } = req.body || {};
  if (!collector_id) {
    return res.status(400).json({ error: "collector_id is required" });
  }

  const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Pickup request not found" });

  const previousStatus = row.status;
  const now = new Date().toISOString();

  db.prepare("UPDATE pickups SET assigned_collector_id = ?, status = 'scheduled', updated_at = ? WHERE id = ?").run(collector_id, now, req.params.id);

  if (previousStatus !== "scheduled") {
    db.prepare(
      "INSERT INTO status_history (pickup_id, status, changed_at, request_id, previous_status, new_status, updated_by, remarks, updated_at) VALUES (?, 'scheduled', ?, ?, ?, 'scheduled', ?, 'Collector assigned', ?)"
    ).run(req.params.id, now, req.params.id, previousStatus, caller.id, now);
  }

  res.json({ ok: true, id: req.params.id, collector_id, status: "scheduled" });
});

// ---------- Waste categories ----------

// List waste categories
app.get("/api/categories", function (req, res) {
  res.json(db.prepare("SELECT * FROM waste_categories WHERE is_active = 1 ORDER BY name").all());
});

// Add waste category (admin only)
app.post("/api/categories", requireAuth, function (req, res) {
  const caller = req.user;
  if (caller.role !== "admin") return res.status(403).json({ error: "Admin only" });

  const { name, description } = req.body || {};
  if (!name) return res.status(400).json({ error: "name is required" });

  const now = new Date().toISOString();
  const info = db.prepare("INSERT INTO waste_categories (name, description, is_active, base_price) VALUES (?, ?, 1, 0)").run(name, description || "");
  const cat = db.prepare("SELECT * FROM waste_categories WHERE id = ?").get(info.lastInsertRowid);
  res.json({ ok: true, category: cat });
});

// Update waste category (admin only)
app.patch("/api/categories/:id", requireAuth, function (req, res) {
  const caller = req.user;
  if (caller.role !== "admin") return res.status(403).json({ error: "Admin only" });

  const { name, description, is_active } = req.body || {};
  const updates = {};
  if (name !== undefined) updates.name = name;
  if (description !== undefined) updates.description = description;
  if (is_active !== undefined) updates.is_active = is_active ? 1 : 0;
  updates.updated_at = new Date().toISOString();

  if (Object.keys(updates).length === 0) return res.status(400).json({ error: "No fields to update" });

  const setClause = Object.keys(updates).map((f) => f + " = ?").join(", ");
  const values = Object.values(updates);
  values.push(req.params.id);
  db.prepare("UPDATE waste_categories SET " + setClause + " WHERE id = ?").run(...values);
  res.json({ ok: true, id: req.params.id });
});

// ---------- Status history ----------

// Get status history for a pickup request
app.get("/api/pickups/:id/status_history", requireAuth, function (req, res) {
  const user = req.user;
  const isAdminFlag = user.role === "admin";
  const isCollectorFlag = user.role === "collector" || user.role === "admin";

  const row = db.prepare("SELECT * FROM pickups WHERE id = ?").get(req.params.id);
  if (!row) return res.status(404).json({ error: "Not found" });

  if (row.user_id !== user.id && !isAdminFlag && row.assigned_collector_id !== user.id) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const history = db.prepare("SELECT * FROM status_history WHERE request_id = ? ORDER BY updated_at DESC").all(req.params.id);
  res.json(history);
});

// ---------- Notifications ----------

// Create notification
app.post("/api/notifications", requireAuth, function (req, res) {
  const caller = req.user;
  const isAdminFlag = caller.role === "admin";
  const { user_id, title, message, type } = req.body || {};

  if (!user_id || !title || !message) {
    return res.status(400).json({ error: "user_id, title, and message are required" });
  }

  if (!isAdminFlag && parseInt(user_id, 10) !== caller.id) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const now = new Date().toISOString();
  const info = db.prepare(
    "INSERT INTO notifications (user_id, title, message, type, is_read, created_at) VALUES (?, ?, ?, ?, 0, ?)"
  ).run(user_id, title, message, type || "info", now);

  const notification = db.prepare("SELECT * FROM notifications WHERE id = ?").get(info.lastInsertRowid);
  res.json({ ok: true, notification });
});

// List notifications for a user
app.get("/api/notifications", requireAuth, function (req, res) {
  const caller = req.user;
  const userId = req.query.user_id || caller.id;

  if (parseInt(userId, 10) !== caller.id && caller.role !== "admin") {
    return res.status(403).json({ error: "Forbidden" });
  }

  const notifications = db.prepare("SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC").all(userId);
  res.json(notifications);
});

// Mark notification as read
app.patch("/api/notifications/:id/read", requireAuth, function (req, res) {
  const caller = req.user;
  const notification = db.prepare("SELECT * FROM notifications WHERE id = ?").get(req.params.id);
  if (!notification) return res.status(404).json({ error: "Notification not found" });

  if (notification.user_id !== caller.id && caller.role !== "admin") {
    return res.status(403).json({ error: "Forbidden" });
  }

  db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ?").run(req.params.id);
  res.json({ ok: true, id: req.params.id });
});

// ---------- Stats ----------

app.get("/api/stats", requireAuth, function (req, res) {
  const user = req.user;
  if (user.role !== "admin") return res.status(403).json({ error: "Admin only" });

  const total = db.prepare("SELECT COUNT(*) AS c FROM pickups").get().c;
  const pending = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'pending'").get().c;
  const scheduled = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'scheduled'").get().c;
  const collected = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'collected'").get().c;
  const cancelled = db.prepare("SELECT COUNT(*) AS c FROM pickups WHERE status = 'cancelled'").get().c;
  const users = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;

  res.json({ total, pending, scheduled, collected, cancelled, users });
});

app.listen(PORT, function () {
  console.log("Clean Calicut backend running at http://localhost:" + PORT);
  console.log("Database:", process.env.DB_PATH || "./data/wastepickup.db");
  console.log("Email account:", process.env.EMAIL_USER ? process.env.EMAIL_USER : "NOT FOUND - check .env");

  transporter.verify(function (error) {
    if (error) {
      console.log("Email login FAILED: check your .env SMTP credentials.");
    } else {
      console.log("Email login OK");
    }
  });
});
