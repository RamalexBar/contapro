import { CompanyEinvoicingCard } from "../components/CompanyEinvoicingCard";
import { useState } from "react";
import type { ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "../../../components/ui/Card";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Button } from "../../../components/ui/Button";
import { Select } from "../../../components/ui/Select";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { PlatformAdminLayout } from "../components/PlatformAdminLayout";
import { deleteCompany, listCompanies, sendFactusActivationRequest, setCompanyArchived } from "../api/saas-admin.api";
import type { CompanyWithSubscriptionRecord, FactusActivationAttachmentInput, FactusActivationMediaType } from "../api/saas-admin.api";

const ACCEPTED_MEDIA_TYPES: Record<string, FactusActivationMediaType> = {
  "application/pdf": "application/pdf",
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // FileReader.readAsDataURL da "data:<mime>;base64,<datos>" -- la API solo quiere <datos>.
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(file);
  });
}

async function toAttachment(file: File): Promise<FactusActivationAttachmentInput> {
  const mediaType = ACCEPTED_MEDIA_TYPES[file.type];
  if (!mediaType) throw new Error(`Formato no soportado: ${file.name} (solo PDF, JPG o PNG)`);
  return { filename: file.name, mediaType, base64: await fileToBase64(file) };
}

interface FileSlotProps {
  label: string;
  file: File | null;
  onChange: (file: File | null) => void;
}

function FileSlot({ label, file, onChange }: FileSlotProps) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      <input
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.files?.[0] ?? null)}
        className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-200"
      />
      {file && <span className="mt-1 block text-xs text-success-600">{file.name}</span>}
    </label>
  );
}

/** Panel interno (no autoservicio del cliente): un operador de Contapro recibe por WhatsApp/correo
 * los 5 documentos de activacion de un NIT nuevo y los carga aca -- el backend arma el correo con
 * los adjuntos y lo manda a activacion@factus.com.co (ver SendFactusActivationRequestUseCase). No
 * hay paso de "el cliente sube sus propios documentos" -- decision explicita, ver memoria del
 * proyecto (contact-channel-pending / factus-qa-answers). */
interface FactusActivationFormProps {
  company: CompanyWithSubscriptionRecord;
  onSuccess: () => void;
  onCancel: () => void;
}

function FactusActivationForm({ company, onSuccess, onCancel }: FactusActivationFormProps) {
  const [integrationVersion, setIntegrationVersion] = useState<"v1" | "v2">("v2");
  const [isPersonaNatural, setIsPersonaNatural] = useState(false);
  const [rut, setRut] = useState<File | null>(null);
  const [legalRepCertificate, setLegalRepCertificate] = useState<File | null>(null);
  const [legalRepId, setLegalRepId] = useState<File | null>(null);
  const [purchaseProof, setPurchaseProof] = useState<File | null>(null);
  const [logo, setLogo] = useState<File | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!rut || !legalRepId || !purchaseProof || !logo) throw new Error("Faltan documentos obligatorios");
      if (!isPersonaNatural && !legalRepCertificate) throw new Error("Falta el certificado de representación legal (o marcá \"Persona natural\")");
      return sendFactusActivationRequest(company.companyId, {
        integrationVersion,
        rut: await toAttachment(rut),
        legalRepCertificate: isPersonaNatural ? null : await toAttachment(legalRepCertificate as File),
        legalRepId: await toAttachment(legalRepId),
        purchaseProof: await toAttachment(purchaseProof),
        logo: await toAttachment(logo),
      });
    },
    onSuccess,
  });

  return (
    <Card className="mt-4">
      <h2 className="font-semibold text-slate-900">Solicitar activación Factus — {company.companyName}</h2>
      <p className="mt-1 text-sm text-slate-500">
        NIT {company.nit}. Se manda un correo con los adjuntos a activacion@factus.com.co.
      </p>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Select label="Versión de integración" value={integrationVersion} onChange={(e) => setIntegrationVersion(e.target.value as "v1" | "v2")}>
          <option value="v2">v2</option>
          <option value="v1">v1</option>
        </Select>

        <label className="flex items-end gap-2 pb-2 text-sm text-slate-700">
          <input type="checkbox" checked={isPersonaNatural} onChange={(e) => setIsPersonaNatural(e.target.checked)} />
          Persona natural (sin certificado de representación legal)
        </label>

        <FileSlot label="RUT actualizado" file={rut} onChange={setRut} />
        {!isPersonaNatural && (
          <FileSlot label="Certificado de existencia y representación legal" file={legalRepCertificate} onChange={setLegalRepCertificate} />
        )}
        <FileSlot label="Cédula del representante legal" file={legalRepId} onChange={setLegalRepId} />
        <FileSlot label="Comprobante de compra del paquete/certificado" file={purchaseProof} onChange={setPurchaseProof} />
        <FileSlot label="Logo (PNG o JPG)" file={logo} onChange={setLogo} />
      </div>

      <div className="mt-4 flex items-center gap-2">
        <Button loading={mutation.isPending} onClick={() => mutation.mutate()}>
          Enviar a Factus
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={mutation.isPending}>
          Cancelar
        </Button>
      </div>

      {mutation.isError && (
        <Alert tone="danger" className="mt-3">
          {(mutation.error as Error).message}
        </Alert>
      )}
    </Card>
  );
}

/** Pago (plan distinto de la prueba gratis, suscripcion vigente) y todavia sin Factus. */
function needsInvoicingActivation(c: CompanyWithSubscriptionRecord): boolean {
  const paid = Boolean(c.planCode) && c.planCode !== "TRIAL";
  const current = c.subscriptionStatus === "ACTIVE" || c.subscriptionStatus === "GRACE_PERIOD";
  return c.isActive && paid && current && c.electronicInvoicingProvider !== "FACTUS";
}

/** Borrar definitivamente una empresa archivada: hay que escribir su nombre exacto. */
function DeleteCompanyCard({ company, onDone, onCancel }: { company: CompanyWithSubscriptionRecord; onDone: () => void; onCancel: () => void }) {
  const [confirmName, setConfirmName] = useState("");
  const mutation = useMutation({ mutationFn: () => deleteCompany(company.companyId, confirmName), onSuccess: onDone });
  const matches = confirmName.trim() === company.companyName.trim();
  return (
    <Card className="mt-4 border-danger-200">
      <h2 className="font-semibold text-danger-700">Borrar definitivamente — {company.companyName}</h2>
      <p className="mt-1 text-sm text-slate-600">
        Se borra todo: contabilidad, ventas, inventario, clientes, usuarios, nómina y su auditoría. <b>No se puede deshacer.</b> Si vino del combo de
        Cajapro y allá se renueva, Cajapro la vuelve a crear vacía.
      </p>
      <label className="mt-3 block text-sm text-slate-700">
        Para confirmar, escriba el nombre: <b>{company.companyName}</b>
        <input
          value={confirmName}
          onChange={(e) => setConfirmName(e.target.value)}
          autoComplete="off"
          className="mt-1 block w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm"
        />
      </label>
      {mutation.error && (
        <Alert tone="danger" className="mt-3">
          {(mutation.error as Error).message}
        </Alert>
      )}
      <div className="mt-3 flex gap-2">
        <Button variant="danger" disabled={!matches} loading={mutation.isPending} onClick={() => mutation.mutate()}>
          Borrar definitivamente
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={mutation.isPending}>
          Cancelar
        </Button>
      </div>
    </Card>
  );
}

export function CompaniesPage() {
  const { data, isLoading } = useQuery({ queryKey: ["saas-admin", "companies"], queryFn: listCompanies });
  const [activationCompanyId, setActivationCompanyId] = useState<string | null>(null);
  const [justSentFor, setJustSentFor] = useState<string | null>(null);

  const queryClient = useQueryClient();
  // Las archivadas no salen en la lista, salvo que se pidan
  const [showArchived, setShowArchived] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const archiveMutation = useMutation({
    mutationFn: ({ id, archived }: { id: string; archived: boolean }) => setCompanyArchived(id, archived),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["saas-admin", "companies"] }),
    onError: (err: Error) => setActionError(err.message),
  });
  const archivedCount = data?.data.filter((c) => !c.isActive).length ?? 0;
  const rows = data?.data.filter((c) => showArchived || c.isActive) ?? [];
  const deletingCompany = data?.data.find((c) => c.companyId === deletingId) ?? null;

  const activationCompany = data?.data.find((c) => c.companyId === activationCompanyId) ?? null;
  const [einvoicingCompanyId, setEinvoicingCompanyId] = useState<string | null>(null);
  const einvoicingCompany = data?.data.find((c) => c.companyId === einvoicingCompanyId) ?? null;
  const pending = data?.data.filter(needsInvoicingActivation) ?? [];
  const openActivation = (companyId: string) => {
    setJustSentFor(null);
    setActivationCompanyId(companyId);
  };

  return (
    <PlatformAdminLayout>
      <h1 className="mb-4 text-lg font-semibold text-slate-900">Empresas</h1>

      {pending.length > 0 && (
        <Card className="mb-4 border-warning-200 bg-warning-50">
          <h2 className="font-semibold text-slate-900">Pendientes por activar facturación electrónica ({pending.length})</h2>
          <p className="mt-1 text-sm text-slate-600">
            Ya pagaron y todavía no facturan con Factus. Pídeles el RUT, el certificado de existencia y representación
            legal (si es empresa), la cédula del representante legal y el logo, y envíalos a Factus.
          </p>
          <ul className="mt-3 divide-y divide-warning-200">
            {pending.map((c) => (
              <li key={c.companyId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="text-sm">
                  <p className="font-medium text-slate-900">
                    {c.companyName} <span className="font-normal text-slate-500">· NIT {c.nit} · {c.planName}</span>
                  </p>
                  <p className="text-xs text-slate-500">
                    {c.factusActivationRequestedAt
                      ? `Documentos enviados a Factus el ${c.factusActivationRequestedAt.slice(0, 10)}: cuando lleguen sus credenciales, cárguelas en «Configurar facturación».`
                      : "Documentos sin enviar a Factus."}
                  </p>
                </div>
                <div className="flex gap-1">
                  {c.factusActivationRequestedAt && (
                    <Button size="sm" onClick={() => setEinvoicingCompanyId(c.companyId)}>
                      Configurar facturación
                    </Button>
                  )}
                  <Button size="sm" variant={c.factusActivationRequestedAt ? "secondary" : "primary"} onClick={() => openActivation(c.companyId)}>
                    {c.factusActivationRequestedAt ? "Reenviar documentos" : "Enviar documentos a Factus"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-2 flex items-center justify-between gap-3 text-sm">
        <label className="flex items-center gap-2 text-slate-600">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          Ver archivadas ({archivedCount})
        </label>
        <p className="text-xs text-slate-500">Archivar: nadie entra, no se cobra ni se mandan recordatorios. No se borra nada y se puede reactivar.</p>
      </div>
      {actionError && (
        <Alert tone="danger" className="mb-2">
          {actionError}
        </Alert>
      )}

      <Card noPadding>
        {isLoading ? (
          <Spinner />
        ) : (
          <Table>
            <TableHead>
              <tr>
                <Th>Empresa</Th>
                <Th>NIT</Th>
                <Th>Activa</Th>
                <Th>Suscripcion</Th>
                <Th>Plan</Th>
                <Th>Facturación</Th>
                <Th>Registrada</Th>
                <Th>Vence</Th>
                <Th></Th>
              </tr>
            </TableHead>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.companyId}>
                  <Td>{c.companyName}</Td>
                  <Td>{c.nit}</Td>
                  <Td>
                    <Badge tone={c.isActive ? "success" : "neutral"}>{c.isActive ? "Si" : "Archivada"}</Badge>
                  </Td>
                  <Td>{c.subscriptionStatus ?? "-"}</Td>
                  <Td>{c.planName ?? "-"}</Td>
                  <Td>
                    {c.electronicInvoicingProvider === "FACTUS" ? (
                      <Badge tone="success">Factus activo</Badge>
                    ) : needsInvoicingActivation(c) ? (
                      <Badge tone="warning">Por activar</Badge>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </Td>
                  <Td>{c.registeredAt.slice(0, 10)}</Td>
                  <Td>{c.currentPeriodEnd ? c.currentPeriodEnd.slice(0, 10) : "-"}</Td>
                  <Td>
                    <div className="flex flex-wrap justify-end gap-1">
                      {c.isActive ? (
                        <>
                          <Button size="sm" variant="secondary" onClick={() => openActivation(c.companyId)}>
                            Solicitar activación Factus
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => setEinvoicingCompanyId(c.companyId)}>
                            Configurar facturación
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={archiveMutation.isPending && archiveMutation.variables?.id === c.companyId}
                            onClick={() => {
                              setActionError(null);
                              archiveMutation.mutate({ id: c.companyId, archived: true });
                            }}
                          >
                            Archivar
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={archiveMutation.isPending && archiveMutation.variables?.id === c.companyId}
                            onClick={() => {
                              setActionError(null);
                              archiveMutation.mutate({ id: c.companyId, archived: false });
                            }}
                          >
                            Reactivar
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => setDeletingId(c.companyId)}>
                            Borrar…
                          </Button>
                        </>
                      )}
                    </div>
                  </Td>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      {deletingCompany && (
        <DeleteCompanyCard
          company={deletingCompany}
          onDone={() => {
            setDeletingId(null);
            queryClient.invalidateQueries({ queryKey: ["saas-admin", "companies"] });
          }}
          onCancel={() => setDeletingId(null)}
        />
      )}

      {justSentFor && (
        <Alert tone="success" className="mt-4">
          Solicitud de activación enviada a activacion@factus.com.co.
        </Alert>
      )}

      {einvoicingCompany && (
        <CompanyEinvoicingCard
          key={einvoicingCompany.companyId}
          companyId={einvoicingCompany.companyId}
          companyName={einvoicingCompany.companyName}
          onClose={() => setEinvoicingCompanyId(null)}
        />
      )}

      {activationCompany && (
        <FactusActivationForm
          company={activationCompany}
          onSuccess={() => {
            setJustSentFor(activationCompany.companyId);
            setActivationCompanyId(null);
          }}
          onCancel={() => setActivationCompanyId(null)}
        />
      )}
    </PlatformAdminLayout>
  );
}
