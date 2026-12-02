import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { createCompanyNumberingResolution, getCompanyEinvoicing, setCompanyFactusCredentials } from "../api/saas-admin.api";

const EMPTY_RESOLUTION = { resolutionNumber: "", prefix: "", rangeFrom: "", rangeTo: "", validFrom: "", validUntil: "", nextNumber: "" };
const EMPTY_CREDENTIALS = { clientId: "", clientSecret: "", email: "", password: "" };

/**
 * Panel → Empresas → «Configurar facturación»: el operador registra la resolucion DIAN y carga las
 * credenciales de Factus (las que Factus le manda al operador) sin entrar a la cuenta del cliente.
 * Usa los mismos casos de uso que Integraciones del cliente (ver electronic-invoicing-admin.routes.ts).
 */
export function CompanyEinvoicingCard({ companyId, companyName, onClose }: { companyId: string; companyName: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const queryKey = ["saas-admin", "company-einvoicing", companyId];
  const { data, isLoading, isError, error } = useQuery({ queryKey, queryFn: () => getCompanyEinvoicing(companyId) });
  const [resolution, setResolution] = useState(EMPTY_RESOLUTION);
  const [credentials, setCredentials] = useState(EMPTY_CREDENTIALS);
  const [credentialsSaved, setCredentialsSaved] = useState(false);
  // La tarjeta se pinta debajo de la tabla de empresas: sin esto, tocar «Configurar facturación» parece no hacer nada.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rootRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [companyId]);

  const resolutionMutation = useMutation({
    mutationFn: () =>
      createCompanyNumberingResolution(companyId, {
        resolutionNumber: resolution.resolutionNumber.trim(),
        prefix: resolution.prefix.trim().toUpperCase(),
        rangeFrom: Number(resolution.rangeFrom),
        rangeTo: Number(resolution.rangeTo),
        validFrom: resolution.validFrom,
        validUntil: resolution.validUntil,
        nextNumber: resolution.nextNumber ? Number(resolution.nextNumber) : undefined,
      }),
    onSuccess: () => {
      setResolution(EMPTY_RESOLUTION);
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const credentialsMutation = useMutation({
    mutationFn: () =>
      setCompanyFactusCredentials(companyId, {
        clientId: credentials.clientId.trim(),
        clientSecret: credentials.clientSecret.trim(),
        email: credentials.email.trim(),
        password: credentials.password,
      }),
    onSuccess: () => {
      setCredentials(EMPTY_CREDENTIALS);
      setCredentialsSaved(true);
      queryClient.invalidateQueries({ queryKey });
    },
  });

  const salesResolutions = (data?.resolutions ?? []).filter((r) => r.documentType === "FACTURA_VENTA");
  const hasActiveResolution = salesResolutions.some((r) => r.isActive);
  const from = Number(resolution.rangeFrom);
  const to = Number(resolution.rangeTo);
  const resolutionError =
    resolution.rangeFrom && resolution.rangeTo && to < from
      ? "El rango \"hasta\" debe ser mayor o igual que \"desde\""
      : resolution.validFrom && resolution.validUntil && resolution.validUntil < resolution.validFrom
        ? "La fecha de vencimiento debe ser posterior a la de inicio"
        : resolution.nextNumber && from > 0 && to > 0 && (Number(resolution.nextNumber) < from || Number(resolution.nextNumber) > to)
          ? "El siguiente número debe estar dentro del rango"
          : null;
  const resolutionValid =
    resolution.resolutionNumber.trim() && resolution.prefix.trim() && from > 0 && to > 0 && resolution.validFrom && resolution.validUntil && !resolutionError;
  const credentialsValid = credentials.clientId.trim() && credentials.clientSecret.trim() && credentials.email.trim() && credentials.password;
  const factusActive = data?.provider === "FACTUS" && data.hasFactusCredentials;

  return (
    <div ref={rootRef} className="scroll-mt-4">
    <Card
      title={`Facturación electrónica · ${companyName}`}
      className="mt-6"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cerrar
        </Button>
      }
    >
      {isLoading && <Spinner />}
      {isError && <Alert tone="danger">{(error as Error).message}</Alert>}

      {data && (
        <div className="space-y-6">
          <div className="flex flex-wrap gap-2 text-sm">
            <span>Proveedor:</span>
            <Badge tone={factusActive ? "success" : "neutral"}>{factusActive ? "Factus activo" : data.provider === "FACTUS" ? "Factus sin credenciales" : "Directo"}</Badge>
            <Badge tone={hasActiveResolution ? "success" : "warning"}>{hasActiveResolution ? "Con resolución DIAN" : "Sin resolución DIAN"}</Badge>
          </div>

          <section>
            <h3 className="mb-1 text-sm font-semibold text-slate-900">1. Resolución DIAN de factura de venta</h3>
            <p className="mb-3 text-xs text-slate-500">
              Los datos salen de la plataforma de Factus de la empresa: Configuración → Rangos de numeración → Nuevo → Rango autorizado → Buscar. Si
              Factus dice que no hay prefijos asociados al software, el cliente debe asociar el prefijo en MUISCA primero.
            </p>
            {salesResolutions.length > 0 && (
              <Table>
                <TableHead>
                  <tr>
                    <Th>Resolución</Th>
                    <Th>Prefijo</Th>
                    <Th>Rango</Th>
                    <Th>Siguiente</Th>
                    <Th>Vigencia</Th>
                    <Th>Estado</Th>
                  </tr>
                </TableHead>
                <TableBody>
                  {salesResolutions.map((r) => (
                    <TableRow key={r.id}>
                      <Td>{r.resolutionNumber}</Td>
                      <Td>{r.prefix}</Td>
                      <Td>
                        {r.rangeFrom} - {r.rangeTo}
                      </Td>
                      <Td>{r.currentNumber === 0 ? r.rangeFrom : r.currentNumber + 1}</Td>
                      <Td>
                        {r.validFrom.slice(0, 10)} a {r.validUntil.slice(0, 10)}
                      </Td>
                      <Td>
                        <Badge tone={r.isActive ? "success" : "neutral"}>{r.isActive ? "Activa" : "Inactiva"}</Badge>
                      </Td>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <form
              className="mt-3 grid max-w-xl grid-cols-2 gap-3"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                if (resolutionValid) resolutionMutation.mutate();
              }}
            >
              <Input label="Número de resolución" value={resolution.resolutionNumber} onChange={(e) => setResolution({ ...resolution, resolutionNumber: e.target.value })} />
              <Input label="Prefijo" value={resolution.prefix} onChange={(e) => setResolution({ ...resolution, prefix: e.target.value })} />
              <Input label="Desde" type="number" min={1} value={resolution.rangeFrom} onChange={(e) => setResolution({ ...resolution, rangeFrom: e.target.value })} />
              <Input label="Hasta" type="number" min={1} value={resolution.rangeTo} onChange={(e) => setResolution({ ...resolution, rangeTo: e.target.value })} />
              <Input label="Vigente desde" type="date" value={resolution.validFrom} onChange={(e) => setResolution({ ...resolution, validFrom: e.target.value })} />
              <Input label="Vigente hasta" type="date" value={resolution.validUntil} onChange={(e) => setResolution({ ...resolution, validUntil: e.target.value })} />
              <div className="col-span-2">
                <Input
                  label="Siguiente número a usar (opcional)"
                  type="number"
                  min={1}
                  value={resolution.nextNumber}
                  onChange={(e) => setResolution({ ...resolution, nextNumber: e.target.value })}
                  hint="Solo si la resolución ya se usó con otro programa (Siigo, Alegra…): la última factura que hizo allá + 1. Vacío = empieza en Desde."
                />
              </div>
              {resolutionError && (
                <div className="col-span-2">
                  <Alert tone="danger">{resolutionError}</Alert>
                </div>
              )}
              {resolutionMutation.isError && (
                <div className="col-span-2">
                  <Alert tone="danger">{(resolutionMutation.error as Error).message}</Alert>
                </div>
              )}
              <div className="col-span-2">
                <Button type="submit" size="sm" loading={resolutionMutation.isPending} disabled={!resolutionValid}>
                  Guardar resolución
                </Button>
              </div>
            </form>
          </section>

          <section>
            <h3 className="mb-1 text-sm font-semibold text-slate-900">2. Credenciales de Factus (Producción)</h3>
            <p className="mb-3 text-xs text-slate-500">
              Las del correo de Factus, bloque «Ambiente: Producción». Al guardar se crea el rango en Factus con la resolución activa, se cifran y no
              se vuelven a mostrar. Requiere plan pago y la resolución del paso 1.
            </p>
            {data.hasFactusCredentials && (
              <Alert tone="info" className="mb-3">
                Esta empresa ya tiene credenciales de Factus. Llenar el formulario las reemplaza.
              </Alert>
            )}
            <form
              className="grid max-w-xl grid-cols-2 gap-3"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                if (credentialsValid) credentialsMutation.mutate();
              }}
            >
              <Input label="Client ID" autoComplete="off" value={credentials.clientId} onChange={(e) => setCredentials({ ...credentials, clientId: e.target.value })} />
              <Input
                label="Client Secret"
                type="password"
                autoComplete="new-password"
                value={credentials.clientSecret}
                onChange={(e) => setCredentials({ ...credentials, clientSecret: e.target.value })}
              />
              <Input label="Usuario de Factus (correo)" autoComplete="off" value={credentials.email} onChange={(e) => setCredentials({ ...credentials, email: e.target.value })} />
              <Input
                label="Contraseña de Factus"
                type="password"
                autoComplete="new-password"
                value={credentials.password}
                onChange={(e) => setCredentials({ ...credentials, password: e.target.value })}
              />
              {!hasActiveResolution && (
                <div className="col-span-2">
                  <Alert tone="warning">Primero registre la resolución DIAN (paso 1).</Alert>
                </div>
              )}
              {credentialsMutation.isError && (
                <div className="col-span-2">
                  <Alert tone="danger">{(credentialsMutation.error as Error).message}</Alert>
                </div>
              )}
              {credentialsSaved && !credentialsMutation.isPending && (
                <div className="col-span-2">
                  <Alert tone="success">Factus quedó activo para esta empresa. Ya puede emitir su primera factura.</Alert>
                </div>
              )}
              <div className="col-span-2">
                <Button type="submit" size="sm" loading={credentialsMutation.isPending} disabled={!credentialsValid || !hasActiveResolution}>
                  Guardar credenciales y activar Factus
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}
    </Card>
    </div>
  );
}
