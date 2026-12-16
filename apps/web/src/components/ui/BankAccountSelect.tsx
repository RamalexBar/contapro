import { useQuery } from "@tanstack/react-query";
import { listBankAccounts } from "../../features/accounting/api/banking.api";
import { Select } from "./Select";

/**
 * Elegir por cual banco entra o sale la plata (cobros, pagos a proveedores, gastos) cuando el
 * medio no es efectivo: el comprobante queda en la subcuenta 1110xx de ese banco. Solo aparece si
 * la empresa tiene 2 o mas bancos amarrados a su subcuenta; vacio = banco principal.
 */
export function BankAccountSelect({
  method,
  value,
  onChange,
  className,
}: {
  method: string;
  value: string;
  onChange: (bankAccountId: string) => void;
  className?: string;
}) {
  const { data } = useQuery({ queryKey: ["banking", "accounts"], queryFn: listBankAccounts, retry: false });
  const banks = (data?.data ?? []).filter((b) => b.ledgerAccountId);
  if (method === "CASH" || banks.length < 2) return null;
  const primary = banks.find((b) => b.isPrimary);

  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} className={className} title="Banco por donde entra o sale la plata">
      <option value="">{primary ? `${primary.bankName} ${primary.accountNumber.slice(-4)} (principal)` : "Banco principal"}</option>
      {banks
        .filter((b) => !b.isPrimary)
        .map((b) => (
          <option key={b.id} value={b.id}>
            {b.bankName} {b.accountNumber.slice(-4)}
          </option>
        ))}
    </Select>
  );
}
