import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
const db = new Database('./data/wastepickup.db');
const user = db.prepare("SELECT * FROM users WHERE role = 'superadmin'").get();
console.log('Superadmin user:', user);