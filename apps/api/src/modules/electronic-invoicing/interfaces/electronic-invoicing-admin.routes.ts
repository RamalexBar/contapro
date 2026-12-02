import { Router, type NextFunction, type Request, type Response } from "express";
import { basePrisma } from "@erp/database";
import { requirePlatformAdmin } from "../../../shared/middlewares/require-platform-admin.middleware";
import { tenantStorage } from "../../../shared/context/request-context";
import { NotFoundError } from "../../../shared/errors/app-error";
import {
  createResolutionUseCase,
  getProviderSettingsUseCase,
  listResolutionsUseCase,
  setProviderUseCase,
} from "../electronic-invoicing.container";
import { createNumberingResolutionSchema, setElectronicInvoicingProviderSchema } from "./electronic-invoicing.validators";

/**
 * Panel de plataforma → Empresas → «Configurar facturación»: el operador registra la resolucion DIAN
 * y carga las credenciales de Factus de una empresa SIN entrar a su cuenta (Factus le entrega las
 * credenciales al operador, no al cliente). Reusa los mismos casos de uso que la pantalla de
 * Integraciones del cliente, ejecutados dentro del contexto de esa empresa: mismo aislamiento
 * multi-tenant, misma validacion de plan pago, mismo cifrado y misma auditoria (queda con el id del
 * operador como usuario).
 *
 * Se registra en app.ts ANTES de los routers que aplican tenantContextMiddleware a todo lo que pasa
 * por ellos (mismo motivo que payrollPlatformRouter).
 */
export const electronicInvoicingAdminRouter = Router();

const OPERATOR_PERMISSIONS = new Set(["electronic-invoicing.read", "electronic-invoicing.manage"]);

async function asCompany<T>(req: Request, res: Response, fn: () => Promise<T>): Promise<T> {
  const companyId = String(req.params.id);
  const company = await basePrisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
  if (!company) throw new NotFoundError("Empresa", companyId);
  return tenantStorage.run(
    {
      companyId,
      branchId: null,
      userId: String(res.locals.platformAdminId),
      roles: ["PLATFORM_ADMIN"],
      permissions: OPERATOR_PERMISSIONS,
      ipAddress: req.ip,
      userAgent: req.headers["user-agent"],
    },
    fn
  );
}

const handle =
  (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

electronicInvoicingAdminRouter.get(
  "/admin/companies/:id/einvoicing",
  requirePlatformAdmin,
  handle(async (req, res) => {
    const result = await asCompany(req, res, async () => {
      const [settings, resolutions] = await Promise.all([getProviderSettingsUseCase.execute(), listResolutionsUseCase.execute()]);
      return { ...settings, resolutions };
    });
    res.json(result);
  })
);

electronicInvoicingAdminRouter.post(
  "/admin/companies/:id/einvoicing/numbering-resolutions",
  requirePlatformAdmin,
  handle(async (req, res) => {
    const body = createNumberingResolutionSchema.parse(req.body);
    res.status(201).json(await asCompany(req, res, () => createResolutionUseCase.execute(body)));
  })
);

electronicInvoicingAdminRouter.put(
  "/admin/companies/:id/einvoicing/provider",
  requirePlatformAdmin,
  handle(async (req, res) => {
    const body = setElectronicInvoicingProviderSchema.parse(req.body);
    await asCompany(req, res, () => setProviderUseCase.execute(body));
    res.status(204).send();
  })
);
