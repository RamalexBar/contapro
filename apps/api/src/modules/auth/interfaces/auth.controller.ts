import type { NextFunction, Request, Response } from "express";
import type { LoginUseCase } from "../application/use-cases/login.use-case";
import type { RegisterCompanyUseCase } from "../application/use-cases/register-company.use-case";
import type { RefreshTokenUseCase } from "../application/use-cases/refresh-token.use-case";
import type { LogoutUseCase } from "../application/use-cases/logout.use-case";
import type { RequestPasswordResetUseCase } from "../application/use-cases/request-password-reset.use-case";
import type { ResetPasswordUseCase } from "../application/use-cases/reset-password.use-case";
import type { SwitchBranchUseCase } from "../application/use-cases/switch-branch.use-case";
import type { LoginWithLinkUseCase } from "../application/use-cases/login-links.use-case";
import type { ChangePasswordUseCase } from "../application/use-cases/change-password.use-case";
import { z } from "zod";
import { switchBranchSchema } from "@erp/shared-types";
import { getTenantContext } from "../../../shared/context/request-context";
import { forgotPasswordSchema, loginSchema, refreshTokenSchema, registerCompanySchema, resetPasswordSchema } from "./auth.validators";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Escriba la contrasena actual"),
  newPassword: z.string().min(8, "La contrasena nueva debe tener al menos 8 caracteres").max(200),
});

export class AuthController {
  constructor(
    private readonly loginUseCase: LoginUseCase,
    private readonly registerCompanyUseCase: RegisterCompanyUseCase,
    private readonly refreshTokenUseCase: RefreshTokenUseCase,
    private readonly logoutUseCase: LogoutUseCase,
    private readonly requestPasswordResetUseCase: RequestPasswordResetUseCase,
    private readonly resetPasswordUseCase: ResetPasswordUseCase,
    private readonly switchBranchUseCase: SwitchBranchUseCase,
    private readonly loginWithLinkUseCase: LoginWithLinkUseCase,
    private readonly changePasswordUseCase: ChangePasswordUseCase
  ) {}

  changePassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = changePasswordSchema.parse(req.body);
      res.json(
        await this.changePasswordUseCase.execute(getTenantContext().userId, body, { ipAddress: req.ip, userAgent: req.headers["user-agent"] })
      );
    } catch (err) {
      next(err);
    }
  };

  /** Entrar con un enlace de un solo uso (boton «Entrar a Contapro» de Cajapro). */
  loginWithLink = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { token } = z.object({ token: z.string().min(20).max(200) }).parse(req.body);
      res.json(await this.loginWithLinkUseCase.execute({ token, ipAddress: req.ip, userAgent: req.headers["user-agent"] }));
    } catch (err) {
      next(err);
    }
  };

  listMyBranches = async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = getTenantContext();
      const data = await this.switchBranchUseCase.listSelectable(ctx.userId, ctx.companyId, ctx.permissions.has("branch.manage"));
      res.json({ data, currentBranchId: ctx.branchId });
    } catch (err) {
      next(err);
    }
  };

  switchBranch = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ctx = getTenantContext();
      const body = switchBranchSchema.parse(req.body);
      res.json(
        await this.switchBranchUseCase.execute({
          userId: ctx.userId,
          companyId: ctx.companyId,
          branchId: body.branchId,
          canManageBranches: ctx.permissions.has("branch.manage"),
        })
      );
    } catch (err) {
      next(err);
    }
  };

  login = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = loginSchema.parse(req.body);
      const result = await this.loginUseCase.execute({
        email: body.email,
        password: body.password,
        companyId: body.companyId,
        ipAddress: req.ip,
        userAgent: req.headers["user-agent"],
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  registerCompany = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = registerCompanySchema.parse(req.body);
      const result = await this.registerCompanyUseCase.execute(body);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  };

  refresh = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = refreshTokenSchema.parse(req.body);
      const result = await this.refreshTokenUseCase.execute(body.refreshToken);
      res.json(result);
    } catch (err) {
      next(err);
    }
  };

  logout = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = refreshTokenSchema.parse(req.body);
      await this.logoutUseCase.execute(body.refreshToken);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };

  forgotPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = forgotPasswordSchema.parse(req.body);
      await this.requestPasswordResetUseCase.execute(body.email);
      // Mismo mensaje exista o no el correo -- evita revelar que correos estan registrados.
      res.json({ message: "Si el correo existe, te enviamos un enlace para restablecer tu contraseña." });
    } catch (err) {
      next(err);
    }
  };

  resetPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const body = resetPasswordSchema.parse(req.body);
      await this.resetPasswordUseCase.execute(body.token, body.newPassword);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  };
}
