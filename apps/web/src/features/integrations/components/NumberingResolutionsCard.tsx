import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Card } from "../../../components/ui/Card";
import { Button } from "../../../components/ui/Button";
import { Input } from "../../../components/ui/Input";
import { Table, TableHead, TableBody, TableRow, Th, Td } from "../../../components/ui/Table";
import { Badge } from "../../../components/ui/Badge";
import { Alert } from "../../../components/ui/Alert";
import { Spinner } from "../../../components/ui/Spinner";
import { useAuthStore } from "../../auth/hooks/useAuthStore";
import { createNumberingResolution, listNumberingResolutions } from "../api/integrations.api";

const EMPTY = { resolutionNumber: "", prefix: "", rangeFrom: "", rangeTo: "", validFrom: "", validUntil: "", nextNumber: "" };

/**
 * Resoluciones de numeracion DIAN de factura de venta. Son los datos de la resolucion que la DIAN le
 * expide a la empresa (MUISCA); Factus la usa para crear el rango al activar el proveedor.
 */
export function NumberingResolutionsCard() {
  const queryClient = useQueryClient();
  const canManage = useAuthStore((s) => s.hasPermission("electronic-invoicing.manage"));
  const { data, isLoading, isError, error } = useQuery({ queryKey: ["numbering-resolutions"], queryFn: listNumberingResolutions });
  const [form, setForm] = useState(EMPTY);
  const [showForm, setShowForm] = useState(false);

  const createMutation = useMutation({
    mutationFn: () =>
      createNumberingResolution({
        resolutionNumber: form.resolutionNumber.trim(),
        prefix: form.prefix.trim().toUpperCase(),
        rangeFrom: Number(form.rangeFrom),
        rangeTo: Number(form.rangeTo),
        validFrom: form.validFrom,
        validUntil: form.validUntil,
        nextNumber: form.nextNumber ? Number(form.nextNumber) : undefined,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["numbering-resolutions"] });
      setForm(EMPTY);
      setShowForm(false);
    },
  });

  const from = Number(form.rangeFrom);
  const to = Number(form.rangeTo);
  const rangeError = form.rangeFrom && form.rangeTo && to < from ? "El rango \"hasta\" debe ser mayor o igual que \"desde\"" : null;
  const dateError = form.validFrom && form.validUntil && form.validUntil < form.validFrom ? "La fecha de vencimiento debe ser posterior a la de inicio" : null;
  const nextError =
    form.nextNumber && from > 0 && to > 0 && (Number(form.nextNumber) < from || Number(form.nextNumber) > to) ? "El siguiente numero debe estar dentro del rango" : null;
  const valid =
    form.resolutionNumber.trim() && form.prefix.trim() && from > 0 && to > 0 && form.validFrom && form.validUntil && !rangeError && !dateError && !nextError;

  const salesResolutions = (data ?? []).filter((r) => r.documentType === "FACTURA_VENTA");

  return (
    <Card title="Numeracion DIAN (resolucion de factura de venta)" className="mb-6">
      <p className="mb-4 text-sm text-slate-500">
        Los datos de la resolucion de facturacion que la DIAN le autorizo a la empresa: numero de resolucion, prefijo,
        rango y vigencia. Estan en el formulario 1876 de la DIAN o en la plataforma de Factus, en Rangos de numeracion.
      </p>

      {isLoading && <Spinner />}
      {isError && <Alert tone="danger">{(error as Error).message}</Alert>}

      {data && salesResolutions.length === 0 && !showForm && (
        <Alert tone="warning" className="mb-3">
          No hay ninguna resolucion de factura de venta registrada. Sin ella no se puede activar Factus.
        </Alert>
      )}

      {salesResolutions.length > 0 && (
        <Table>
          <TableHead>
            <tr>
              <Th>Resolucion</Th>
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

      {canManage && !showForm && (
        <Button size="sm" variant="secondary" className="mt-3" onClick={() => setShowForm(true)}>
          Registrar resolucion
        </Button>
      )}

      {canManage && showForm && (
        <form
          className="mt-4 grid max-w-xl grid-cols-2 gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) createMutation.mutate();
          }}
        >
          <Input
            label="Numero de resolucion"
            value={form.resolutionNumber}
            onChange={(e) => setForm({ ...form, resolutionNumber: e.target.value })}
            placeholder="18764000000000"
            required
          />
          <Input label="Prefijo" value={form.prefix} onChange={(e) => setForm({ ...form, prefix: e.target.value })} placeholder="FE" required />
          <Input label="Desde" type="number" min={1} value={form.rangeFrom} onChange={(e) => setForm({ ...form, rangeFrom: e.target.value })} required />
          <Input label="Hasta" type="number" min={1} value={form.rangeTo} onChange={(e) => setForm({ ...form, rangeTo: e.target.value })} required />
          <Input label="Vigente desde" type="date" value={form.validFrom} onChange={(e) => setForm({ ...form, validFrom: e.target.value })} required />
          <Input label="Vigente hasta" type="date" value={form.validUntil} onChange={(e) => setForm({ ...form, validUntil: e.target.value })} required />
          <div className="col-span-2">
            <Input
              label="Siguiente numero a usar (opcional)"
              type="number"
              min={1}
              value={form.nextNumber}
              onChange={(e) => setForm({ ...form, nextNumber: e.target.value })}
              hint="Solo si la resolucion ya se uso con otro programa (Siigo, Alegra...): la ultima factura que hizo alla + 1. Vacio = empieza en Desde."
            />
          </div>
          {(rangeError || dateError || nextError) && (
            <div className="col-span-2">
              <Alert tone="danger">{rangeError ?? dateError ?? nextError}</Alert>
            </div>
          )}
          {createMutation.isError && (
            <div className="col-span-2">
              <Alert tone="danger">{(createMutation.error as Error).message}</Alert>
            </div>
          )}
          <div className="col-span-2 flex gap-2">
            <Button type="submit" loading={createMutation.isPending} disabled={!valid}>
              Guardar resolucion
            </Button>
            <Button type="button" variant="secondary" onClick={() => setShowForm(false)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
