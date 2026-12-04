import { MemoryStore, rateLimit } from "express-rate-limit";

// One store per limiter (a store can't be shared), so the counts can be cleared.
const healthStore = new MemoryStore();
const publicLeadStore = new MemoryStore();
const loginStore = new MemoryStore();

// Clears all counts. Tests call it between tests, so one can't lock out the next.
export async function resetRateLimits() {
  await Promise.all([
    healthStore.resetAll(),
    publicLeadStore.resetAll(),
    loginStore.resetAll(),
  ]);
}

// All counts are in memory: fine for one API process.

// Health: 60 per IP per minute. Each one queries the database, so it can't be
// unlimited. An uptime monitor stays well under this.
export const healthLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests. Try again in a minute." },
  store: healthStore,
});

// Public lead form: 5 per IP per minute. Honeypot hits count too.
export const publicLeadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many requests. Try again in a minute." },
  store: publicLeadStore,
});

// Login: 10 failed attempts per IP per 15 minutes. Successful ones don't count.
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many login attempts. Try again in 15 minutes." },
  store: loginStore,
});
