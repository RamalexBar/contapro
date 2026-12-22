import { describe, expect, it, vi } from "vitest";
import type { AuditService } from "../../../audit/application/audit.service";
import type { IUserRepository, UserWithAccess } from "../../domain/user.repository";
import { hashSecret, sha256, verifySecret } from "../../infrastructure/password-hasher.service";
import { RefreshTokenUseCase, REFRESH_REUSE_GRACE_MS } from "./refresh-token.use-case";
import { ChangePasswordUseCase } from "./change-password.use-case";

vi.mock("../../infrastructure/jwt.service", () => ({
  signAccessToken: () => "access-new",
  signRefreshToken: (p: { tokenId: string }) => `refresh-${p.tokenId}`,
  verifyRefreshToken: () => ({ sub: "user-1", tokenId: "t-1" }),
}));

function makeRepo(user: UserWithAccess, stored: { revokedAt: Date | null } = { revokedAt: null }) {
  const token = { id: "t-1", userId: "user-1", expiresAt: new Date(Date.now() + 86_400_000), revokedAt: stored.revokedAt };
  const repo = {
    passwordHash: user.passwordHash,
    revokedAll: false,
    findRefreshToken: vi.fn(async (hash: string) => (hash === sha256("refresh-old") ? token : null)),
    revokeRefreshToken: vi.fn(async () => {
      token.revokedAt = new Date();
    }),
    saveRefreshToken: vi.fn(async () => undefined),
    findByIdWithAccess: vi.fn(async () => ({ ...user, passwordHash: repo.passwordHash })),
    updatePassword: vi.fn(async (_id: string, hash: string) => {
      repo.passwordHash = hash;
    }),
    revokeAllRefreshTokensForUser: vi.fn(async () => {
      repo.revokedAll = true;
      token.revokedAt ??= new Date();
      token.expiresAt = new Date(Date.now() - 1);
    }),
    resetFailedLogins: vi.fn(async () => undefined),
    updateLastLogin: vi.fn(async () => undefined),
  };
  return repo;
}

const audit = { recordWithoutContext: vi.fn(async () => undefined) } as unknown as AuditService;

async function makeUser(password = "Vieja1234!"): Promise<UserWithAccess> {
  return {
    id: "user-1",
    email: "ana@empresa.com",
    fullName: "Ana",
    companyId: "company-1",
    defaultBranchId: "branch-1",
    roles: [],
    permissions: [],
    passwordHash: await hashSecret(password),
    isActive: true,
    companyIsActive: true,
  } as unknown as UserWithAccess;
}

describe("RefreshTokenUseCase — no saca al login por peticiones simultaneas", () => {
  it("gives a new session to the second request that arrives with the token just rotated", async () => {
    const repo = makeRepo(await makeUser());
    const useCase = new RefreshTokenUseCase(repo as unknown as IUserRepository);

    await useCase.execute("refresh-old");
    const second = await useCase.execute("refresh-old");

    expect(second.accessToken).toBe("access-new");
    expect(repo.revokeRefreshToken).toHaveBeenCalledTimes(1);
  });

  it("still rejects a token revoked longer ago than the grace window", async () => {
    const repo = makeRepo(await makeUser(), { revokedAt: new Date(Date.now() - REFRESH_REUSE_GRACE_MS - 1000) });
    const useCase = new RefreshTokenUseCase(repo as unknown as IUserRepository);
    await expect(useCase.execute("refresh-old")).rejects.toThrow(/revocado/);
  });
});

describe("ChangePasswordUseCase", () => {
  it("changes the password with the current one, closes other sessions and returns a new one", async () => {
    const repo = makeRepo(await makeUser());
    const useCase = new ChangePasswordUseCase(repo as unknown as IUserRepository, audit);

    const session = await useCase.execute("user-1", { currentPassword: "Vieja1234!", newPassword: "Nueva5678!" }, {});

    expect(await verifySecret("Nueva5678!", repo.passwordHash)).toBe(true);
    expect(repo.revokedAll).toBe(true);
    expect(session.accessToken).toBe("access-new");
  });

  it("leaves no grace for the old session token after a password change", async () => {
    const repo = makeRepo(await makeUser());
    const refresh = new RefreshTokenUseCase(repo as unknown as IUserRepository);
    await refresh.execute("refresh-old"); // rotado hace un instante: dentro del margen
    await new ChangePasswordUseCase(repo as unknown as IUserRepository, audit).execute(
      "user-1",
      { currentPassword: "Vieja1234!", newPassword: "Nueva5678!" },
      {}
    );
    await expect(refresh.execute("refresh-old")).rejects.toThrow();
  });

  it("rejects a wrong current password and a new one equal to the current", async () => {
    const repo = makeRepo(await makeUser());
    const useCase = new ChangePasswordUseCase(repo as unknown as IUserRepository, audit);

    await expect(useCase.execute("user-1", { currentPassword: "otra", newPassword: "Nueva5678!" }, {})).rejects.toThrow(/actual no es correcta/);
    await expect(useCase.execute("user-1", { currentPassword: "Vieja1234!", newPassword: "Vieja1234!" }, {})).rejects.toThrow(/distinta/);
    expect(repo.updatePassword).not.toHaveBeenCalled();
  });
});
