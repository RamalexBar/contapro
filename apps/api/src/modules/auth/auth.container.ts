import { PrismaAuditLogRepository } from "../audit/infrastructure/prisma-audit-log.repository";
import { AuditService } from "../audit/application/audit.service";
// Instancias propias, no importadas de saas-admin.container.ts: ese modulo no necesita nada de
// auth, pero acoplar todo su container aqui solo para 2 repos de solo-lectura seria innecesario.
// Ambos repos son basePrisma sin estado, instanciarlos aqui es seguro (mismo criterio ya usado
// para PrismaSupplierRepository en electronic-invoicing.container.ts).
import { PrismaPlanRepository } from "../saas-admin/infrastructure/prisma-plan.repository";
import { PrismaSubscriptionRepository } from "../saas-admin/infrastructure/prisma-subscription.repository";
import { PrismaUserRepository } from "./infrastructure/prisma-user.repository";
import { PrismaPasswordResetTokenRepository } from "./infrastructure/prisma-password-reset-token.repository";
import { ResendPasswordResetNotifier } from "./infrastructure/resend-password-reset-notifier";
import { ResendNewCompanyNotifier } from "./infrastructure/resend-new-company-notifier";
import { LoginUseCase } from "./application/use-cases/login.use-case";
import { RegisterCompanyUseCase } from "./application/use-cases/register-company.use-case";
import { RefreshTokenUseCase } from "./application/use-cases/refresh-token.use-case";
import { LogoutUseCase } from "./application/use-cases/logout.use-case";
import { RequestPasswordResetUseCase } from "./application/use-cases/request-password-reset.use-case";
import { ResetPasswordUseCase } from "./application/use-cases/reset-password.use-case";
import { SwitchBranchUseCase } from "./application/use-cases/switch-branch.use-case";
import { ChangePasswordUseCase } from "./application/use-cases/change-password.use-case";
import { CreateLoginLinkUseCase, LoginWithLinkUseCase } from "./application/use-cases/login-links.use-case";
import { PrismaLoginLinkRepository } from "./infrastructure/prisma-login-link.repository";
import { AuthController } from "./interfaces/auth.controller";

const userRepo = new PrismaUserRepository();
const planRepo = new PrismaPlanRepository();
const subscriptionRepo = new PrismaSubscriptionRepository();
const auditService = new AuditService(new PrismaAuditLogRepository());
const passwordResetTokenRepo = new PrismaPasswordResetTokenRepository();
const passwordResetNotifier = new ResendPasswordResetNotifier();
const newCompanyNotifier = new ResendNewCompanyNotifier();
const loginLinkRepo = new PrismaLoginLinkRepository();

/** Lo usa partner-api (boton «Entrar a Contapro» de Cajapro): se exporta la instancia, no se duplica. */
export const createLoginLinkUseCase = new CreateLoginLinkUseCase(userRepo, loginLinkRepo);

export const authController = new AuthController(
  new LoginUseCase(userRepo, auditService),
  new RegisterCompanyUseCase(userRepo, planRepo, subscriptionRepo, newCompanyNotifier),
  new RefreshTokenUseCase(userRepo),
  new LogoutUseCase(userRepo, auditService),
  new RequestPasswordResetUseCase(userRepo, passwordResetTokenRepo, passwordResetNotifier),
  new ResetPasswordUseCase(userRepo, passwordResetTokenRepo),
  new SwitchBranchUseCase(userRepo, auditService),
  new LoginWithLinkUseCase(userRepo, loginLinkRepo, auditService),
  new ChangePasswordUseCase(userRepo, auditService)
);
