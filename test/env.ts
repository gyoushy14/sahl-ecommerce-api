/**
 * Shared test environment.
 *
 * The e2e suite runs against a DEDICATED PostgreSQL database
 * (sahl_ecommerce_test on port 5433, started via docker-compose.test.yml),
 * so developer data in the dev database is never touched.
 */
export const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '3100',
  API_PREFIX: 'api',
  DATABASE_URL: 'postgres://postgres:postgres@localhost:5433/sahl_ecommerce_test',
  JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef',
  JWT_ACCESS_EXPIRES_IN: '15m',
  JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef',
  JWT_REFRESH_EXPIRES_IN: '7d',
  PAYMENT_PROVIDER_URL: 'https://payments.example.com',
  PAYMENT_PROVIDER_SECRET: 'test-provider-secret',
  PAYMENT_WEBHOOK_SECRET: 'test-webhook-secret-0123456789abcdef',
  PAYMENT_MOCK_MODE: 'success',
  PAYMENT_TIMEOUT_MS: '1000',
  PAYMENT_MAX_ATTEMPTS: '3',
  PAYMENT_BASE_DELAY_MS: '5',
  CORS_ORIGIN: '*',
  THROTTLE_TTL_MS: '60000',
  THROTTLE_LIMIT: '100000',
};

/** Apply the test env to process.env (idempotent). */
export function applyTestEnv(): void {
  Object.assign(process.env, TEST_ENV);
}