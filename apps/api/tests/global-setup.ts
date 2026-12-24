import { execSync } from 'child_process';
import path from 'path';

/**
 * Vitest global setup: applies Prisma migrations to the dedicated test database
 * before any test file runs. Test files themselves never touch the development database.
 */
export default async function globalSetup(): Promise<void> {
  const cwd = path.resolve(__dirname, '..');
  const databaseUrl = process.env.TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/nexamove_test?schema=public';
  console.log('[tests] applying migrations to test database...');
  execSync('npx prisma migrate deploy', {
    cwd,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });
}
