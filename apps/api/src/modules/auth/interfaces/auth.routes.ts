import { Router } from "express";
import { tenantContextMiddleware } from "../../../shared/middlewares/tenant-context.middleware";
import { authRateLimiter, refreshRateLimiter } from "../../../shared/middlewares/rate-limit.middleware";
import { authController } from "../auth.container";

export const authRouter = Router();

authRouter.post("/auth/register-company", authRateLimiter, authController.registerCompany);
authRouter.post("/auth/login", authRateLimiter, authController.login);
authRouter.post("/auth/link-login", authRateLimiter, authController.loginWithLink);
authRouter.post("/auth/refresh", refreshRateLimiter, authController.refresh);
authRouter.post("/auth/change-password", authRateLimiter, tenantContextMiddleware, authController.changePassword);
authRouter.post("/auth/logout", tenantContextMiddleware, authController.logout);
authRouter.get("/auth/branches", tenantContextMiddleware, authController.listMyBranches);
authRouter.post("/auth/switch-branch", tenantContextMiddleware, authController.switchBranch);
authRouter.post("/auth/forgot-password", authRateLimiter, authController.forgotPassword);
authRouter.post("/auth/reset-password", authRateLimiter, authController.resetPassword);
