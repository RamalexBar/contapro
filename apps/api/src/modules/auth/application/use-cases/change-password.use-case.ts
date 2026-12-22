import { UnauthorizedError, ValidationError } from "../../../../shared/errors/app-error";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IUserRepository } from "../../domain/user.repository";
import { hashSecret, verifySecret } from "../../infrastructure/password-hasher.service";
import { issueSession, type IssuedSession } from "../issue-session";

/**
 * Cambiar la propia contrasena estando dentro (menu del usuario). Pide la actual, cierra las demas
 * sesiones abiertas con la contrasena vieja (igual que el restablecimiento por correo) y devuelve
 * una sesion nueva para que quien la cambio siga trabajando sin volver a entrar.
 */
export class ChangePasswordUseCase {
  constructor(private readonly userRepo: IUserRepository, private readonly audit: AuditService) {}

  async execute(
    userId: string,
    input: { currentPassword: string; newPassword: string },
    meta: { ipAddress?: string; userAgent?: string }
  ): Promise<IssuedSession> {
    const user = await this.userRepo.findByIdWithAccess(userId);
    if (!user || !user.isActive) throw new UnauthorizedError("Usuario inactivo o inexistente");
    if (!(await verifySecret(input.currentPassword, user.passwordHash))) {
      throw new ValidationError("La contrasena actual no es correcta");
    }
    if (input.newPassword.length < 8) throw new ValidationError("La contrasena nueva debe tener al menos 8 caracteres");
    if (input.newPassword === input.currentPassword) throw new ValidationError("La contrasena nueva debe ser distinta de la actual");

    await this.userRepo.updatePassword(user.id, await hashSecret(input.newPassword));
    await this.userRepo.revokeAllRefreshTokensForUser(user.id);
    await this.audit.recordWithoutContext(
      user.companyId,
      user.id,
      { action: "PASSWORD_CHANGED", entityType: "User", entityId: user.id, description: `${user.email} cambio su contrasena` },
      meta
    );
    return issueSession(this.userRepo, this.audit, user, meta, `${user.email} volvio a entrar tras cambiar su contrasena`);
  }
}
