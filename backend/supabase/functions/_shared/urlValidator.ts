/**
 * Defensive URL validation to prevent Server-Side Request Forgery (SSRF).
 * Blocks loopback, RFC 1918 private subnets, cloud metadata services, and non-HTTP protocols.
 */
export function validateImageUrl(urlStr: string): { valid: boolean; error?: string } {
  if (!urlStr || typeof urlStr !== 'string') {
    return { valid: false, error: 'Missing or invalid URL' };
  }

  // Allow inline base64 images
  if (urlStr.startsWith('data:image/')) {
    return { valid: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    return { valid: false, error: 'Malformed URL format' };
  }

  // Enforce HTTP(S) - block file://, gopher://, ftp://, etc.
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Protocol not allowed; only HTTP and HTTPS are permitted' };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Block loopback addresses
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '::1' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.local')
  ) {
    return { valid: false, error: 'Access to loopback/internal hosts is blocked' };
  }

  // Block cloud instance metadata IP (169.254.169.254)
  if (hostname === '169.254.169.254' || hostname.startsWith('169.254.')) {
    return { valid: false, error: 'Access to cloud instance metadata is blocked' };
  }

  // Block RFC 1918 Private IPv4 Networks
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
    return { valid: false, error: 'Private IP addresses are blocked' };
  }
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
    return { valid: false, error: 'Private IP addresses are blocked' };
  }
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
    return { valid: false, error: 'Private IP addresses are blocked' };
  }

  return { valid: true };
}
