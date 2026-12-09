// db.js — SQLite database setup for Clean Calicut backend
// Uses better-sqlite3 for synchronous, persistent storage.
// Firebase Authentication is preserved for login; user profiles and all
// business data live in SQLite.
import Database from "better-sqlite3";
import fs from "fs";
import path from "path";

const DB_PATH = process.env.DB_PATH || "./data/wastepickup.db";

// Make sure the data folder exists
const dir = path.dirname(DB_PATH);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

const db = new Database(DB_PATH);
// WAL mode for better concurrency
db.pragma("journal_mode = WAL");

// Create users table if not exists (preserve existing data)
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    firebase_uid TEXT UNIQUE,
    email TEXT NOT NULL,
    name TEXT,
    phone TEXT,
    address TEXT,
    district TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    password_hash TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );
`);

// Migrate existing users table: make firebase_uid nullable if it has NOT NULL constraint
const userTableInfo = db.prepare("PRAGMA table_info(users)").all();
const firebaseUidCol = userTableInfo.find((c) => c.name === "firebase_uid");
if (firebaseUidCol && firebaseUidCol.notnull === 1) {
  // Recreate table to allow NULL firebase_uid (for local-auth users)
  db.exec("BEGIN TRANSACTION");
  db.exec("CREATE TABLE users_new (id INTEGER PRIMARY KEY AUTOINCREMENT, firebase_uid TEXT UNIQUE, email TEXT NOT NULL, name TEXT, phone TEXT, address TEXT, district TEXT, role TEXT NOT NULL DEFAULT 'user', password_hash TEXT, is_active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)");
  db.exec("INSERT INTO users_new SELECT id, firebase_uid, email, name, phone, address, district, role, password_hash, is_active, created_at FROM users");
  db.exec("DROP TABLE users");
  db.exec("ALTER TABLE users_new RENAME TO users");
  db.exec("COMMIT");
}

// Add missing columns to existing users table (safe migration)
const userColumns = db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
if (!userColumns.includes("phone")) db.exec("ALTER TABLE users ADD COLUMN phone TEXT");
if (!userColumns.includes("address")) db.exec("ALTER TABLE users ADD COLUMN address TEXT");
if (!userColumns.includes("district")) db.exec("ALTER TABLE users ADD COLUMN district TEXT");
if (!userColumns.includes("password_hash")) db.exec("ALTER TABLE users ADD COLUMN password_hash TEXT");
if (!userColumns.includes("is_active")) db.exec("ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");

// Create pickups table if not exists (preserve existing data)
db.exec(`
  CREATE TABLE IF NOT EXISTS pickups (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    service TEXT,
    price INTEGER,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    address TEXT NOT NULL,
    area TEXT,
    date TEXT NOT NULL,
    slot TEXT NOT NULL,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    worker_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);

// Add new columns to existing pickups table (safe migration)
const pickupColumns = db.prepare("PRAGMA table_info(pickups)").all().map((c) => c.name);
if (!pickupColumns.includes("waste_type")) db.exec("ALTER TABLE pickups ADD COLUMN waste_type TEXT");
if (!pickupColumns.includes("quantity")) db.exec("ALTER TABLE pickups ADD COLUMN quantity TEXT");
if (!pickupColumns.includes("pickup_address")) db.exec("ALTER TABLE pickups ADD COLUMN pickup_address TEXT");
if (!pickupColumns.includes("pickup_date")) db.exec("ALTER TABLE pickups ADD COLUMN pickup_date TEXT");
if (!pickupColumns.includes("assigned_collector_id")) db.exec("ALTER TABLE pickups ADD COLUMN assigned_collector_id TEXT");
if (!pickupColumns.includes("district")) db.exec("ALTER TABLE pickups ADD COLUMN district TEXT");

// Backfill new columns from existing columns where data exists
try {
  db.exec("UPDATE pickups SET waste_type = COALESCE(waste_type, service) WHERE waste_type IS NULL");
  db.exec("UPDATE pickups SET pickup_address = COALESCE(pickup_address, address) WHERE pickup_address IS NULL");
  db.exec("UPDATE pickups SET pickup_date = COALESCE(pickup_date, date) WHERE pickup_date IS NULL");
  db.exec("UPDATE pickups SET district = COALESCE(district, area) WHERE district IS NULL");
} catch (e) {
  // Best-effort backfill; non-fatal
}

// Create status_history table if not exists (preserve existing data)
db.exec(`
  CREATE TABLE IF NOT EXISTS status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL,
    previous_status TEXT,
    new_status TEXT NOT NULL,
    updated_by TEXT,
    remarks TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (request_id) REFERENCES pickups(id)
  );
`);

// Add missing columns to existing status_history table (safe migration)
const historyColumns = db.prepare("PRAGMA table_info(status_history)").all().map((c) => c.name);
if (!historyColumns.includes("request_id")) db.exec("ALTER TABLE status_history ADD COLUMN request_id TEXT");
if (!historyColumns.includes("previous_status")) db.exec("ALTER TABLE status_history ADD COLUMN previous_status TEXT");
if (!historyColumns.includes("new_status")) db.exec("ALTER TABLE status_history ADD COLUMN new_status TEXT");
if (!historyColumns.includes("updated_by")) db.exec("ALTER TABLE status_history ADD COLUMN updated_by TEXT");
if (!historyColumns.includes("remarks")) db.exec("ALTER TABLE status_history ADD COLUMN remarks TEXT");
if (!historyColumns.includes("updated_at")) db.exec("ALTER TABLE status_history ADD COLUMN updated_at TEXT");

// Backfill request_id from pickup_id
try {
  db.exec("UPDATE status_history SET request_id = COALESCE(request_id, pickup_id) WHERE request_id IS NULL");
  db.exec("UPDATE status_history SET new_status = COALESCE(new_status, status) WHERE new_status IS NULL");
  db.exec("UPDATE status_history SET updated_at = COALESCE(updated_at, changed_at) WHERE updated_at IS NULL");
  db.exec("UPDATE status_history SET updated_by = COALESCE(updated_by, changed_by) WHERE updated_by IS NULL");
} catch (e) {
  // Best-effort backfill; non-fatal
}

// Create waste_categories table if not exists (preserve existing data)
db.exec(`
  CREATE TABLE IF NOT EXISTS waste_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    base_price INTEGER
  );
`);

// Add missing columns to existing waste_categories table (safe migration)
const catColumns = db.prepare("PRAGMA table_info(waste_categories)").all().map((c) => c.name);
if (!catColumns.includes("description")) db.exec("ALTER TABLE waste_categories ADD COLUMN description TEXT");
if (!catColumns.includes("is_active")) db.exec("ALTER TABLE waste_categories ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1");

// Create collectors table if not exists
db.exec(`
  CREATE TABLE IF NOT EXISTS collectors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    vehicle_number TEXT,
    district TEXT,
    availability TEXT DEFAULT 'available',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    type TEXT DEFAULT 'info',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);

// Create indexes for common queries
db.exec("CREATE INDEX IF NOT EXISTS idx_pickups_user_id ON pickups(user_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_pickups_status ON pickups(status)");
db.exec("CREATE INDEX IF NOT EXISTS idx_pickups_assigned_collector ON pickups(assigned_collector_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_status_history_request ON status_history(request_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_notifications_is_read ON notifications(is_read)");
db.exec("CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)");
db.exec("CREATE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid)");

// ---------- Super Admin tables ----------

// Service areas
db.exec(`
  CREATE TABLE IF NOT EXISTS service_areas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    district TEXT,
    description TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

// Activity logs (append-only, not editable from dashboard)
db.exec(`
  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id INTEGER,
    actor_name TEXT,
    actor_role TEXT,
    activity_type TEXT NOT NULL,
    description TEXT NOT NULL,
    ip_address TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (actor_id) REFERENCES users(id)
  );
`);

// System settings (key-value)
db.exec(`
  CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT,
    updated_at TEXT NOT NULL,
    updated_by INTEGER
  );
`);

// Create indexes for new tables
db.exec("CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at)");
db.exec("CREATE INDEX IF NOT EXISTS idx_activity_logs_actor ON activity_logs(actor_id)");
db.exec("CREATE INDEX IF NOT EXISTS idx_activity_logs_type ON activity_logs(activity_type)");
db.exec("CREATE INDEX IF NOT EXISTS idx_service_areas_active ON service_areas(is_active)");

// Create sessions table for token-based authentication
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token)");
db.exec("CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)");

// Create password_reset_tokens table
db.exec(`
  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token TEXT UNIQUE NOT NULL,
    expires_at TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);
db.exec("CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_token ON password_reset_tokens(token)");

// Seed waste categories if empty
const catCount = db.prepare("SELECT COUNT(*) AS c FROM waste_categories").get().c;
if (catCount === 0) {
  const insert = db.prepare("INSERT INTO waste_categories (name, description, is_active, base_price) VALUES (?, ?, ?, ?)");
  insert.run("Dry Waste", "Paper, plastic, metal, glass and other dry recyclables", 1, 49);
  insert.run("Wet Waste", "Food scraps, organic waste and compostable materials", 1, 49);
  insert.run("Mixed Waste", "General mixed household waste", 1, 59);
  insert.run("Bulk Waste", "Furniture, appliances and large items", 1, 299);
}

// Seed default service areas if empty
const areaCount = db.prepare("SELECT COUNT(*) AS c FROM service_areas").get().c;
if (areaCount === 0) {
  const insert = db.prepare("INSERT INTO service_areas (name, district, description, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)");
  const now = new Date().toISOString();
  insert.run("Ward 1", "Calicut", "Central city area", now, now);
  insert.run("Ward 2", "Calicut", "North residential zone", now, now);
  insert.run("Ward 3", "Calicut", "South coastal area", now, now);
  insert.run("Ward 4", "Calicut", "East industrial zone", now, now);
  insert.run("Ward 5", "Calicut", "West suburban area", now, now);
}

// Seed default system settings if empty
const settingCount = db.prepare("SELECT COUNT(*) AS c FROM system_settings").get().c;
if (settingCount === 0) {
  const insert = db.prepare("INSERT INTO system_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, NULL)");
  const now = new Date().toISOString();
  insert.run("platform_name", "Clean Calicut", now);
  insert.run("platform_contact_email", "support@cleancalicut.local", now);
  insert.run("platform_contact_phone", "919876543210", now);
  insert.run("service_availability", "1", now);
  insert.run("price_small_bag", "49", now);
  insert.run("price_medium_bag", "59", now);
  insert.run("price_large_bag", "79", now);
  insert.run("price_extra_large_bag", "99", now);
  insert.run("enable_dry_waste", "1", now);
  insert.run("enable_wet_waste", "1", now);
  insert.run("enable_mixed_waste", "1", now);
  insert.run("enable_bulk_waste", "1", now);
}

export default db;
