import dotenv from 'dotenv';
import path from 'path';

// Load apps/api/.env regardless of the process working directory.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && value !== '' ? parsed : fallback;
};

const bool = (value: string | undefined, fallback: boolean) => {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
};

const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  isTest,
  isProduction: process.env.NODE_ENV === 'production',
  PORT: num(process.env.PORT, 4000),
  APP_URL: process.env.APP_URL || 'http://localhost:5173',
  API_URL: process.env.API_URL || 'http://localhost:4000',
  CORS_ORIGINS: (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  DATABASE_URL: process.env.DATABASE_URL || '',
  REDIS_URL: process.env.REDIS_URL || '',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || (isTest ? 'test-access-secret-do-not-use-in-prod' : ''),
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || (isTest ? 'test-refresh-secret-do-not-use-in-prod' : ''),
  JWT_ACCESS_TTL_SECONDS: num(process.env.JWT_ACCESS_TTL_SECONDS, 900),
  JWT_REFRESH_TTL_DAYS: num(process.env.JWT_REFRESH_TTL_DAYS, 30),
  STORAGE_DIR: path.resolve(process.env.STORAGE_DIR || path.resolve(__dirname, '../../storage')),
  MAX_UPLOAD_MB: num(process.env.MAX_UPLOAD_MB, 10),
  OTP_TTL_MINUTES: num(process.env.OTP_TTL_MINUTES, 10),
  OTP_EXPOSE_IN_DEV: bool(process.env.OTP_EXPOSE_IN_DEV, !process.env.NODE_ENV || process.env.NODE_ENV === 'development' || isTest),

  ROUTING_PROVIDER: (process.env.ROUTING_PROVIDER || 'haversine').toLowerCase(),
  OSRM_BASE_URL: process.env.OSRM_BASE_URL || 'https://router.project-osrm.org',
  GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY || '',
  MAPBOX_ACCESS_TOKEN: process.env.MAPBOX_ACCESS_TOKEN || '',
  NOMINATIM_URL: process.env.NOMINATIM_URL || 'https://nominatim.openstreetmap.org',
  GEOCODING_ENABLED: bool(process.env.GEOCODING_ENABLED, true),

  OFFER_TIMEOUT_SECONDS: num(process.env.OFFER_TIMEOUT_SECONDS, 20),
  DISPATCH_RETRY_SECONDS: num(process.env.DISPATCH_RETRY_SECONDS, 30),
  OFFER_RADIUS_KM: num(process.env.OFFER_RADIUS_KM, 15),
  DRIVER_INACTIVITY_MINUTES: num(process.env.DRIVER_INACTIVITY_MINUTES, 3),
  SCHEDULED_DISPATCH_LEAD_MINUTES: num(process.env.SCHEDULED_DISPATCH_LEAD_MINUTES, 30),
  LOCATION_MIN_INTERVAL_MS: num(process.env.LOCATION_MIN_INTERVAL_MS, 4000),
  SCHEDULER_INTERVAL_MS: num(process.env.SCHEDULER_INTERVAL_MS, 5000),

  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: num(process.env.SMTP_PORT, 587),
  SMTP_SECURE: bool(process.env.SMTP_SECURE, false),
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'NexaMove <no-reply@nexamove.co.ke>',

  SMS_PROVIDER: (process.env.SMS_PROVIDER || 'console').toLowerCase(),
  AFRICASTALKING_USERNAME: process.env.AFRICASTALKING_USERNAME || '',
  AFRICASTALKING_API_KEY: process.env.AFRICASTALKING_API_KEY || '',
  AFRICASTALKING_SENDER_ID: process.env.AFRICASTALKING_SENDER_ID || '',
  TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
  TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
  TWILIO_FROM: process.env.TWILIO_FROM || '',

  MPESA_ENV: (process.env.MPESA_ENV || 'sandbox').toLowerCase(),
  MPESA_BASE_URL: process.env.MPESA_BASE_URL || '',
  MPESA_CONSUMER_KEY: process.env.MPESA_CONSUMER_KEY || '',
  MPESA_CONSUMER_SECRET: process.env.MPESA_CONSUMER_SECRET || '',
  MPESA_SHORTCODE: process.env.MPESA_SHORTCODE || '',
  MPESA_PASSKEY: process.env.MPESA_PASSKEY || '',
  MPESA_CALLBACK_URL: process.env.MPESA_CALLBACK_URL || '',
  MPESA_TIMEOUT_URL: process.env.MPESA_TIMEOUT_URL || '',
  MPESA_B2C_SHORTCODE: process.env.MPESA_B2C_SHORTCODE || '',
  MPESA_B2C_INITIATOR_NAME: process.env.MPESA_B2C_INITIATOR_NAME || '',
  MPESA_B2C_SECURITY_CREDENTIAL: process.env.MPESA_B2C_SECURITY_CREDENTIAL || '',
  MPESA_B2C_RESULT_URL: process.env.MPESA_B2C_RESULT_URL || '',
  MPESA_B2C_TIMEOUT_URL: process.env.MPESA_B2C_TIMEOUT_URL || '',
  MPESA_B2C_COMMAND_ID: process.env.MPESA_B2C_COMMAND_ID || 'BusinessPayment',

  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  PUSH_NOTIFICATIONS_ENABLED: bool(process.env.PUSH_NOTIFICATIONS_ENABLED, false),
};

export function validateEnv(): void {
  const problems: string[] = [];
  if (!env.DATABASE_URL) problems.push('DATABASE_URL is required');
  if (!env.JWT_ACCESS_SECRET || env.JWT_ACCESS_SECRET.length < 16) problems.push('JWT_ACCESS_SECRET (min 16 chars) is required');
  if (!env.JWT_REFRESH_SECRET || env.JWT_REFRESH_SECRET.length < 16) problems.push('JWT_REFRESH_SECRET (min 16 chars) is required');
  if (env.isProduction) {
    if (env.JWT_ACCESS_SECRET === 'test-access-secret-do-not-use-in-prod') problems.push('Test JWT secrets cannot be used in production');
    if (env.OTP_EXPOSE_IN_DEV) problems.push('OTP_EXPOSE_IN_DEV must be false in production');
  }
  if (problems.length) {
    throw new Error(`Invalid environment configuration:\n - ${problems.join('\n - ')}`);
  }
}

export const mpesaConfigured = () =>
  Boolean(env.MPESA_CONSUMER_KEY && env.MPESA_CONSUMER_SECRET && env.MPESA_SHORTCODE && env.MPESA_PASSKEY && env.MPESA_CALLBACK_URL);

export const mpesaB2cConfigured = () =>
  Boolean(
    env.MPESA_CONSUMER_KEY &&
      env.MPESA_CONSUMER_SECRET &&
      env.MPESA_B2C_SHORTCODE &&
      env.MPESA_B2C_INITIATOR_NAME &&
      env.MPESA_B2C_SECURITY_CREDENTIAL &&
      env.MPESA_B2C_RESULT_URL &&
      env.MPESA_B2C_TIMEOUT_URL,
  );

export default env;
