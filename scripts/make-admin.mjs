import { createDatabase } from '../src/server/db.mjs';

const username = process.argv[2];
const role = process.argv[3] === 'user' ? 'user' : 'admin';

if (!username) {
  console.error('Usage: node --no-warnings scripts/make-admin.mjs <username> [admin|user]');
  process.exit(1);
}

const db = createDatabase();
try {
  const row = db.findUserByUsername(username);
  if (!row) {
    console.error(`User "${username}" not found.`);
    process.exit(1);
  }
  const updated = db.setUserRole(row.id, role);
  db.recordAuditLog({
    adminId: null,
    adminUsername: 'cli',
    action: 'user.role.cli',
    target: updated.username,
    details: `role=${role}`,
    ip: 'local'
  });
  console.log(`Updated "${updated.username}" role -> ${updated.role}`);
} finally {
  db.close();
}
