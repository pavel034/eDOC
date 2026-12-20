// Imported first by the helpers, so config.ts sees the test database.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5432/edoc_test';
process.env.ADMIN_PASSWORD = 'ChangeMe#123';
process.env.LOG_QUIET = 'true';
process.env.UPLOAD_DIR = process.env.TEST_UPLOAD_DIR ?? '/tmp/edoc-test-uploads';
