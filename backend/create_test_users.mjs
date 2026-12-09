import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
const db = new Database('./data/wastepickup.db');

// Create a test superadmin with known password
const passwordHash = await bcrypt.hash('test1234', 10);
const now = new Date().toISOString();

try {
  const info = db.prepare(
    "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run('superadmin@test.com', 'Test Super Admin', '', 'superadmin', '', '', passwordHash, 1, now);
  console.log('Created superadmin with ID:', info.lastInsertRowid);
} catch (e) {
  console.log('User might already exist:', e.message);
}

// Also create a test admin
const adminHash = await bcrypt.hash('admin1234', 10);
try {
  const info = db.prepare(
    "INSERT INTO users (email, name, phone, role, address, district, password_hash, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).run('admin@test.com', 'Test Admin', '', 'admin', '', '', adminHash, 1, now);
  console.log('Created admin with ID:', info.lastInsertRowid);
} catch (e) {
  console.log('Admin might already exist:', e.message);
}