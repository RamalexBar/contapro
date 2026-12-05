/** "a@x.co, b@y.co; c@z.co" -> ["a@x.co", "b@y.co", "c@z.co"] (sin vacios ni repetidos). */
export function parseEmailList(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Los que no parecen un correo, para avisar antes de enviar. */
export function invalidEmails(emails: string[]): string[] {
  return emails.filter((e) => !EMAIL_PATTERN.test(e));
}
