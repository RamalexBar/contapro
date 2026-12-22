import rateLimit from "express-rate-limit";

/** Limita intentos de login/refresh para mitigar fuerza bruta (se audita ademas en AuditLog). */
export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "TOO_MANY_REQUESTS", message: "Demasiados intentos, intenta mas tarde" },
});

/**
 * Renovar la sesion (cada 15 minutos por usuario y pestana) no es un intento de clave: con el
 * limite de login (20 cada 15 min por IP, compartido) una oficina con varios usuarios detras de la
 * misma IP lo agotaba y a todos los sacaba al login. Limite propio, holgado.
 */
export const refreshRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "TOO_MANY_REQUESTS", message: "Demasiados intentos, intenta mas tarde" },
});

/** Limite general para el resto de la API. */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
});
