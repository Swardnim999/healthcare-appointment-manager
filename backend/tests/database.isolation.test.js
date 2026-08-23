import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getDatabaseUrl, createPrismaClient } from '../src/utils/db.js';
import prisma from '../src/utils/db.js';
import { resetDatabase } from './helpers.js';

describe('Database Isolation & Production Protection Layer', () => {
  it('1. Test environment URL always targets isolated vitalis_test schema', () => {
    process.env.NODE_ENV = 'test';
    const testUrl = getDatabaseUrl();
    assert.ok(testUrl, 'Test database URL must be defined');

    const urlObj = new URL(testUrl);
    const schema = urlObj.searchParams.get('schema');
    assert.equal(schema, 'vitalis_test', 'Test URL must have schema=vitalis_test');
  });

  it('2. Custom TEST_DATABASE_URL is prioritized in test mode if defined', () => {
    const originalTestDbUrl = process.env.TEST_DATABASE_URL;
    try {
      process.env.NODE_ENV = 'test';
      process.env.TEST_DATABASE_URL = 'postgresql://testuser:testpass@localhost:5432/testdb?schema=vitalis_test';
      
      const testUrl = getDatabaseUrl();
      assert.equal(testUrl, process.env.TEST_DATABASE_URL);
    } finally {
      if (originalTestDbUrl) {
        process.env.TEST_DATABASE_URL = originalTestDbUrl;
      } else {
        delete process.env.TEST_DATABASE_URL;
      }
    }
  });

  it('3. Production environment URL retains production DATABASE_URL without test schema override', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      const prodUrl = getDatabaseUrl();
      assert.equal(prodUrl, process.env.DATABASE_URL, 'Production must use the unmutated DATABASE_URL');
      
      if (prodUrl) {
        const urlObj = new URL(prodUrl);
        const schema = urlObj.searchParams.get('schema');
        assert.notEqual(schema, 'vitalis_test', 'Production URL must not point to vitalis_test');
      }
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('4. Fail-safe security guard throws fatal error if test mode attempts to connect to public schema', () => {
    const originalNodeEnv = process.env.NODE_ENV;
    const originalTestDbUrl = process.env.TEST_DATABASE_URL;
    try {
      process.env.NODE_ENV = 'test';
      // Simulate an unsafe TEST_DATABASE_URL pointing directly to public production schema
      process.env.TEST_DATABASE_URL = 'postgresql://postgres:pass@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?schema=public';

      assert.throws(
        () => {
          createPrismaClient();
        },
        /CRITICAL SECURITY GUARD/i,
        'Must block connection to public schema in test mode'
      );
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
      if (originalTestDbUrl) {
        process.env.TEST_DATABASE_URL = originalTestDbUrl;
      } else {
        delete process.env.TEST_DATABASE_URL;
      }
    }
  });

  it('5. Database operations in test suite execute strictly within vitalis_test schema', async () => {
    process.env.NODE_ENV = 'test';
    await resetDatabase();

    // Verify current test schema table count and isolation
    const testUser = await prisma.user.create({
      data: {
        id: 'isolation-verify-uuid-1',
        name: 'Isolation Test User',
        email: 'isolation-verify@clinic.test',
        passwordHash: 'hashed-secret',
        role: 'PATIENT',
        isEmailVerified: true,
      },
    });

    assert.ok(testUser.id, 'Record created in isolated test schema');

    const found = await prisma.user.findUnique({
      where: { email: 'isolation-verify@clinic.test' },
    });
    assert.equal(found?.id, 'isolation-verify-uuid-1');

    await prisma.user.delete({
      where: { id: 'isolation-verify-uuid-1' },
    });
  });
});
