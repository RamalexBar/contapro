import { env } from "../../../config/env";
import type { IInvoiceEmailSender, InvoiceEmailMessage } from "../domain/invoice-email-sender.port";

/**
 * Envio de la factura por Resend (fetch directo, sin SDK), mismo criterio que
 * resend-collection-reminder-notifier.ts. Sin RESEND_API_KEY lanza un error claro.
 */
export class ResendInvoiceEmailSender implements IInvoiceEmailSender {
  async send(message: InvoiceEmailMessage): Promise<void> {
    if (!env.RESEND_API_KEY) {
      throw new Error("RESEND_API_KEY no esta configurado: no se pueden enviar correos");
    }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.RESEND_FROM_EMAIL,
        to: message.to,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        subject: message.subject,
        html: message.html,
        attachments: message.attachments.map((a) => ({ filename: a.filename, content: a.content.toString("base64") })),
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`Resend respondio ${res.status}: ${body}`);
    }
  }
}
