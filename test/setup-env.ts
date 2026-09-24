/**
 * jest setupFiles: applied in EVERY test file's process BEFORE imports,
 * so ConfigModule validation sees the test values.
 */
import { applyTestEnv } from './env';

applyTestEnv();