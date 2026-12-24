/**
 * Per-worker test environment. Runs before test files import any application module,
 * so env.ts / PrismaClient pick up these values. dotenv in env.ts never overrides
 * variables that are already set.
 */
const testDb = process.env.TEST_DATABASE_URL || 'postgresql://postgres@127.0.0.1:5433/nexamove_test?schema=public';

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = testDb;
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789abcdef';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789abcdef';
process.env.JWT_ACCESS_TTL_SECONDS = '900';
process.env.JWT_REFRESH_TTL_DAYS = '30';
process.env.OTP_EXPOSE_IN_DEV = 'true';
process.env.ROUTING_PROVIDER = 'haversine';
process.env.GEOCODING_ENABLED = 'false';
process.env.SMS_PROVIDER = 'console';
process.env.SMTP_HOST = '';
process.env.SCHEDULER_INTERVAL_MS = '600000';

// Mock Daraja endpoint: tests that exercise M-Pesa start a mock HTTP server on this port.
process.env.MPESA_ENV = 'sandbox';
process.env.MPESA_BASE_URL = 'http://127.0.0.1:4599';
process.env.MPESA_CONSUMER_KEY = 'test-consumer-key';
process.env.MPESA_CONSUMER_SECRET = 'test-consumer-secret';
process.env.MPESA_SHORTCODE = '174379';
process.env.MPESA_PASSKEY = 'test-passkey';
process.env.MPESA_CALLBACK_URL = 'http://127.0.0.1:4000/api/v1/payments/mpesa/callback';
process.env.MPESA_B2C_SHORTCODE = '';
process.env.MPESA_B2C_INITIATOR_NAME = '';
process.env.MPESA_B2C_SECURITY_CREDENTIAL = '';
process.env.MPESA_B2C_RESULT_URL = '';
process.env.MPESA_B2C_TIMEOUT_URL = '';
