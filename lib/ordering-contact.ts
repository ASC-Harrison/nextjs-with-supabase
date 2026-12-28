// Current purchasing contact. Annette opted out of inventory notifications.
const EXCLUDED_NOTIFICATION_EMAILS = new Set(["adean@baxterregional.org"]);
const defaultOrderingEmail = "kayalivhuebner@gmail.com";
const configuredOrderingEmail = (process.env.KAYA_EMAIL || defaultOrderingEmail).trim().toLowerCase();
export const ORDERING_EMAIL = configuredOrderingEmail && !EXCLUDED_NOTIFICATION_EMAILS.has(configuredOrderingEmail)
  ? configuredOrderingEmail : defaultOrderingEmail;
export const ORDERING_EMAILS = [ORDERING_EMAIL];

export function orderingRecipients(recipients: string[]) {
  return [...new Set(recipients
    .map(email => email.trim().toLowerCase())
    .filter(email => email && !EXCLUDED_NOTIFICATION_EMAILS.has(email))
    .flatMap(email => email === "brooklyncarter.0716@gmail.com" || email === ORDERING_EMAIL ? ORDERING_EMAILS : [email]))];
}
