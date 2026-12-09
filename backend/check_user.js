const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const db = new Database('./data/wastepickup.db');
const user = db.prepare("SELECT * FROM users WHERE role = 'superadmin'").get();
console.log('Superadmin user:', user);