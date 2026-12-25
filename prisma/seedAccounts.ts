import { validateSeedPasswordValue } from '../src/config/secrets.js';

export type SeedUserRole = 'fan' | 'admin';

export interface SeedUserRecord {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: SeedUserRole;
}

export interface SeedUserStore {
  findByEmail(email: string): Promise<SeedUserRecord | null>;
  create(input: {
    email: string;
    passwordHash: string;
    name: string;
    role: SeedUserRole;
  }): Promise<SeedUserRecord>;
  updateByEmail(
    email: string,
    data: {
      name: string;
      passwordHash: string;
    },
  ): Promise<SeedUserRecord>;
}

export interface SeedAccountsConfig {
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  fanEmail: string;
  fanPassword: string;
  fanName: string;
}

export interface NormalizedSeedAccountsConfig {
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  fanEmail: string;
  fanPassword: string;
  fanName: string;
}

export function validateSeedAccountsConfig(
  config: SeedAccountsConfig,
): NormalizedSeedAccountsConfig {
  const adminEmail = config.adminEmail.trim().toLowerCase();
  const fanEmail = config.fanEmail.trim().toLowerCase();
  const adminName = config.adminName.trim() || 'Match Admin';
  const fanName = config.fanName.trim() || 'Demo Fan';

  if (!adminEmail) {
    throw new Error('ADMIN_EMAIL must not be empty.');
  }
  if (!fanEmail) {
    throw new Error('DEMO_FAN_EMAIL must not be empty.');
  }
  const adminPasswordError = validateSeedPasswordValue(
    config.adminPassword,
    'ADMIN_PASSWORD',
    12,
  );
  if (adminPasswordError) {
    throw new Error(adminPasswordError);
  }
  const fanPasswordError = validateSeedPasswordValue(
    config.fanPassword,
    'DEMO_FAN_PASSWORD',
    8,
  );
  if (fanPasswordError) {
    throw new Error(fanPasswordError);
  }
  if (adminEmail === fanEmail) {
    throw new Error(
      'ADMIN_EMAIL and DEMO_FAN_EMAIL must be distinct email addresses.',
    );
  }

  return {
    adminEmail,
    adminPassword: config.adminPassword,
    adminName,
    fanEmail,
    fanPassword: config.fanPassword,
    fanName,
  };
}

/**
 * Seeds the configured admin and demo fan accounts safely:
 * - Rejects identical admin and fan email addresses.
 * - Never promotes an existing fan account to admin.
 * - Never demotes an existing admin account to fan.
 * - Always writes the configured password hash for the admin account so an unknown password is never retained.
 * - Performs conflict checks before any writes to avoid partial updates.
 */
export async function seedConfiguredAccounts(
  store: SeedUserStore,
  rawConfig: SeedAccountsConfig,
  hashPassword: (password: string) => Promise<string>,
): Promise<{ admin: SeedUserRecord; fan: SeedUserRecord }> {
  const config = validateSeedAccountsConfig(rawConfig);

  const [existingAdmin, existingFan] = await Promise.all([
    store.findByEmail(config.adminEmail),
    store.findByEmail(config.fanEmail),
  ]);

  if (existingAdmin && existingAdmin.role !== 'admin') {
    throw new Error(
      'Refusing to promote an existing non-admin account to admin. Use a dedicated ADMIN_EMAIL.',
    );
  }

  if (existingFan && existingFan.role !== 'fan') {
    throw new Error(
      'Refusing to use an existing admin account as the demo fan account. Use a dedicated DEMO_FAN_EMAIL.',
    );
  }

  const [adminPasswordHash, fanPasswordHash] = await Promise.all([
    hashPassword(config.adminPassword),
    hashPassword(config.fanPassword),
  ]);

  const admin = existingAdmin
    ? await store.updateByEmail(config.adminEmail, {
        name: config.adminName,
        passwordHash: adminPasswordHash,
      })
    : await store.create({
        email: config.adminEmail,
        passwordHash: adminPasswordHash,
        name: config.adminName,
        role: 'admin',
      });

  const fan = existingFan
    ? await store.updateByEmail(config.fanEmail, {
        name: config.fanName,
        passwordHash: fanPasswordHash,
      })
    : await store.create({
        email: config.fanEmail,
        passwordHash: fanPasswordHash,
        name: config.fanName,
        role: 'fan',
      });

  return { admin, fan };
}
