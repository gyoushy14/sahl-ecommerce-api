import * as Joi from 'joi';

/**
 * Environment validation — the application FAILS FAST if required variables
 * are missing or malformed, instead of crashing later with a confusing error.
 *
 * Secrets are validated for minimum length as a guardrail against
 * copy-paste "change-me" values reaching production.
 */
export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production', 'staging').default('development'),
  PORT: Joi.number().port().default(3000),
  API_PREFIX: Joi.string().default('api'),

  // postgres://user:password@host:port/database
  DATABASE_URL: Joi.string()
    .pattern(/^postgres(ql)?:\/\//)
    .required()
    .messages({
      'any.required': 'DATABASE_URL is required (e.g. postgres://user:pass@localhost:5432/db)',
      'string.pattern.base': 'DATABASE_URL must start with postgres://',
    }),

  JWT_ACCESS_SECRET: Joi.string().min(16).required(),
  JWT_ACCESS_EXPIRES_IN: Joi.string().required(),
  JWT_REFRESH_SECRET: Joi.string().min(16).required(),
  JWT_REFRESH_EXPIRES_IN: Joi.string().required(),

  PAYMENT_PROVIDER_URL: Joi.string().uri().default('https://payments.example.com'),
  PAYMENT_PROVIDER_SECRET: Joi.string().min(8).required(),
  PAYMENT_WEBHOOK_SECRET: Joi.string().min(16).required(),
  PAYMENT_MOCK_MODE: Joi.string()
    .valid('success', 'timeout', 'transient-failure', 'permanent-failure')
    .default('success'),
  PAYMENT_TIMEOUT_MS: Joi.number().integer().min(100).default(4000),
  PAYMENT_MAX_ATTEMPTS: Joi.number().integer().min(1).max(5).default(3),
  PAYMENT_BASE_DELAY_MS: Joi.number().integer().min(0).default(200),

  CORS_ORIGIN: Joi.string().default('http://localhost:3000'),

  THROTTLE_TTL_MS: Joi.number().integer().min(1000).default(60000),
  THROTTLE_LIMIT: Joi.number().integer().min(1).default(100),
});

/**
 * Typed accessor for validated config. Keeps stringly-typed process.env out of
 * the rest of the codebase — services read `configService.get('jwt.accessSecret')`.
 */
export interface AppConfig {
  nodeEnv: string;
  port: number;
  apiPrefix: string;
  databaseUrl: string;
  jwt: {
    accessSecret: string;
    accessExpiresIn: string;
    refreshSecret: string;
    refreshExpiresIn: string;
  };
  payment: {
    providerUrl: string;
    providerSecret: string;
    webhookSecret: string;
    mockMode: string;
    timeoutMs: number;
    maxAttempts: number;
    baseDelayMs: number;
  };
  corsOrigin: string;
  throttle: { ttlMs: number; limit: number };
}

export function buildConfig(env: NodeJS.ProcessEnv): AppConfig {
  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: parseInt(env.PORT ?? '3000', 10),
    apiPrefix: env.API_PREFIX ?? 'api',
    databaseUrl: env.DATABASE_URL!,
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET!,
      accessExpiresIn: env.JWT_ACCESS_EXPIRES_IN!,
      refreshSecret: env.JWT_REFRESH_SECRET!,
      refreshExpiresIn: env.JWT_REFRESH_EXPIRES_IN!,
    },
    payment: {
      providerUrl: env.PAYMENT_PROVIDER_URL!,
      providerSecret: env.PAYMENT_PROVIDER_SECRET!,
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET!,
      mockMode: env.PAYMENT_MOCK_MODE ?? 'success',
      timeoutMs: parseInt(env.PAYMENT_TIMEOUT_MS ?? '4000', 10),
      maxAttempts: parseInt(env.PAYMENT_MAX_ATTEMPTS ?? '3', 10),
      baseDelayMs: parseInt(env.PAYMENT_BASE_DELAY_MS ?? '200', 10),
    },
    corsOrigin: env.CORS_ORIGIN ?? '*',
    throttle: {
      ttlMs: parseInt(env.THROTTLE_TTL_MS ?? '60000', 10),
      limit: parseInt(env.THROTTLE_LIMIT ?? '100', 10),
    },
  };
}