const PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /replace[-_ ]?with/i,
  /change[-_ ]?me/i,
  /placeholder/i,
  /your[-_ ]/i,
  /insert[-_ ]/i,
  /example/i,
  /\btodo\b/i,
  /\bdummy\b/i,
  /xxx+/i,
  /<[^>]+>/,
  /^(?:dev|test|default|sample)[-_ ]?(?:jwt|secret|password|admin|fan)/i,
  /^(?:password|admin|secret|qwerty|letmein|welcome)(?:\d|!|_|-)*$/i,
  /^test-only-jwt-secret/i,
];

function isRepeatedCharacter(value: string): boolean {
  return new Set(value).size <= 2;
}

export function isPlaceholderOrWeakSecret(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }
  if (isRepeatedCharacter(trimmed)) {
    return true;
  }
  return PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function validateJwtSecretValue(secret: string): string | null {
  const trimmed = secret.trim();
  if (trimmed.length < 32) {
    return 'JWT_SECRET must be at least 32 characters long.';
  }
  if (isPlaceholderOrWeakSecret(trimmed)) {
    return 'JWT_SECRET must not be a placeholder, repeated-character, or weak default value.';
  }
  return null;
}

export function validateSeedPasswordValue(
  password: string,
  envVarName: string,
  minLength: number,
): string | null {
  if (!password || !password.trim()) {
    return `${envVarName} must not be empty.`;
  }
  if (password.length < minLength) {
    return `${envVarName} must be at least ${minLength} characters long.`;
  }
  if (isPlaceholderOrWeakSecret(password)) {
    return `${envVarName} must not be a placeholder or weak default password.`;
  }
  return null;
}
