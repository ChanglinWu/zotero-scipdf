/** Text of pages that ask for human verification or refuse access. */
export const BLOCKED_PAGE: readonly RegExp[] = [
  /challenges\.cloudflare\.com\/turnstile/im,
  /cf-turnstile/im,
  /Verification\s*[-–]\s*Sci-Hub/im,
  /Altcha/im,
  /проверка на робота/im,
  /DDoS-Guard/im,
  /Just a moment\.\.\./im,
  /Attention Required!.*Cloudflare/im,
  /captcha/im,
  /Access denied/im,
];
