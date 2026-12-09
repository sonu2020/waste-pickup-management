// setup-superadmin.js — Secure one-time Super Admin initialization
// Prompts for name, email, and password locally (never hardcoded, never logged).
// Hashes the password with bcrypt and stores the account in the existing SQLite DB.
//
// Usage:
//   node setup-superadmin.js            # refuses if a superadmin already exists
//   node setup-superadmin.js --force    # allow creating another superadmin
//
// The password is read with hidden input and is NEVER printed to logs.

import "dotenv/config";
import readline from "readline";
import bcrypt from "bcryptjs";
import db from "./db.js";

const FORCE = process.argv.includes("--force");

function fail(msg) {
  console.error("ERROR: " + msg);
  process.exit(1);
}

async function main() {
  // Guard: prevent duplicate superadmin creation unless --force
  const existing = db
    .prepare("SELECT id, email FROM users WHERE role = 'superadmin'")
    .all();
  if (existing.length > 0 && !FORCE) {
    console.log("A Super Admin account already exists:");
    for (const u of existing) console.log("  - " + u.email + " (id " + u.id + ")");
    console.log("");
    console.log(
      "Refusing to create a duplicate. Sign in with the existing account," +
        "\nor re-run with --force to create an additional Super Admin."
    );
    process.exit(0);
  }

  console.log("=== Clean Calicut — Super Admin Setup ===");
  console.log("(Enter details below. The password is hidden and never logged.)\n");

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: !!process.stdin.isTTY,
  });

  const ask = (question) =>
    new Promise((resolve) => rl.question(question, (a) => resolve(a.trim())));

  const askHidden = (question) =>
    new Promise((resolve) => {
      if (process.stdin.isTTY) {
        // Mute stdout so the typed password is not echoed (real terminal only)
        const originalWrite = process.stdout.write.bind(process.stdout);
        process.stdout.write = function (chunk, ...args) {
          if (String(chunk).includes(question)) {
            return originalWrite(chunk, ...args);
          }
          return originalWrite("", ...args);
        };
        rl.question(question, (answer) => {
          process.stdout.write = originalWrite;
          process.stdout.write("\n");
          resolve(answer.trim());
        });
      } else {
        rl.question(question, (answer) => resolve(answer.trim()));
      }
    });

  const name = await ask("Full name: ");
  if (!name) { rl.close(); fail("Name is required."); }

  const email = await ask("Email: ");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    rl.close();
    fail("A valid email is required.");
  }

  const dup = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (dup) {
    rl.close();
    fail(
      "Email already registered (id " +
        dup.id +
        "). Use a different email or promote the existing account instead."
    );
  }

  const password = await askHidden("Password (min 8 chars, hidden): ");
  if (!password || password.length < 8) {
    rl.close();
    fail("Password must be at least 8 characters.");
  }
  const confirm = await askHidden("Confirm password (hidden): ");
  if (password !== confirm) { rl.close(); fail("Passwords do not match."); }

  const phone = await ask("Phone (optional): ");
  rl.close();

  // Hash with the existing bcrypt implementation (10 rounds, same as server.js)
  const passwordHash = await bcrypt.hash(password, 10);
  const now = new Date().toISOString();

  const info = db
    .prepare(
      "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, 'superadmin', '', '', ?, 1, ?)"
    )
    .run(email, name, phone || "", passwordHash, now);

  const user = db
    .prepare(
      "SELECT id, email, name, role, is_active, created_at FROM users WHERE id = ?"
    )
    .get(info.lastInsertRowid);

  console.log("\nSuper Admin account created successfully:");
  console.log("  ID:    " + user.id);
  console.log("  Name:  " + user.name);
  console.log("  Email: " + user.email);
  console.log("  Role:  " + user.role);
  console.log(
    "\nSign in at http://localhost:8000/signin.html with this email and the password you entered."
  );
  console.log("Then open http://localhost:8000/superadmin.html");
  process.exit(0);
}

main().catch((e) => {
  console.error("Setup failed: " + e.message);
  process.exit(1);
});