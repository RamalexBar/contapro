/** Correo con la factura electronica (PDF + XML adjuntos) a los destinatarios que elige el usuario. */
export interface InvoiceEmailMessage {
  to: string[];
  /** Correo de la empresa emisora: si el destinatario responde, le llega a ella, no a Contapro. */
  replyTo: string | null;
  subject: string;
  html: string;
  attachments: Array<{ filename: string; content: Buffer }>;
}

export interface IInvoiceEmailSender {
  send(message: InvoiceEmailMessage): Promise<void>;
}
