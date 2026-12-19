# Soporte por legalizar (`pending-supports`)

Igual que "Soporte por legalizar" de Siigo (Compras y gastos): una bandeja de soportes de compras o gastos
(foto, PDF o XML) que alguien sube —por ejemplo quien hizo la compra— para que el contador los cause después.

- `POST /pending-supports` `{fileName, mimeType, fileBase64, note?}` — sube un soporte (máx. 10 MB). Estado `PENDING` ("Sin causar").
- `GET /pending-supports?status=PENDING|POSTED|DISCARDED` — lista. `GET /pending-supports/:id/file` — el archivo.
- `POST /pending-supports/:id/post` `{documentType: PURCHASE|EXPENSE, documentId, documentLabel}` — "Causado", enlazado al documento.
- `POST /pending-supports/:id/discard` — "Descartado" (no se borra).

Permisos: lectura con `suppliers.read` o `expense.read`; subir/causar/descartar con `suppliers.manage` o `expense.manage`
(el soporte termina en una compra o en un gasto). El cambio de estado es `updateMany` con `status: PENDING` en el filtro,
así que dos personas no pueden causar el mismo soporte dos veces. Auditoría: `SUPPORT_UPLOADED/POSTED/DISCARDED`.

Archivo: en Cloudflare R2 si están las variables `R2_*` (`companies/<id>/pending-supports/<id>`), si no en la columna `data`.

Web: pestaña en `SuppliersPage` (`PendingSupportsSection`). "Causar compra" → `/purchases?supportId=`, "Causar gasto" →
`/expenses?supportId=`: `usePendingSupportFromUrl` descarga el archivo, lo pasa por el lector con IA de ese formulario
(compras acepta XML; gastos solo foto/PDF, con XML abre el formulario vacío) y al registrar marca el soporte como causado.

Probado en vivo (local): subir XML → Causar gasto → registrar → soporte Causado con el gasto. La lectura con IA
desde el soporte no se probó en esta pasada (usa los mismos lectores ya existentes).
