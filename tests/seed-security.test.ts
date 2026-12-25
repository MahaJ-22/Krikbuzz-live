import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { describe, expect, it } from 'vitest';
import {
  seedConfiguredAccounts,
  type SeedUserRecord,
  type SeedUserStore,
} from '../prisma/seedAccounts.js';

function createInMemorySeedStore(initial: SeedUserRecord[] = []): SeedUserStore & {
  users: SeedUserRecord[];
} {
  const users = initial.map((u) => ({ ...u }));
  return {
    users,
    async findByEmail(email) {
      return users.find((u) => u.email === email) ?? null;
    },
    async create(input) {
      const record: SeedUserRecord = {
        id: crypto.randomUUID(),
        email: input.email,
        passwordHash: input.passwordHash,
        name: input.name,
        role: input.role,
      };
      users.push(record);
      return record;
    },
    async updateByEmail(email, data) {
      const user = users.find((u) => u.email === email);
      if (!user) {
        throw new Error(`User not found: ${email}`);
      }
      user.name = data.name;
      user.passwordHash = data.passwordHash;
      return user;
    },
  };
}

const fastHash = (password: string) => bcrypt.hash(password, 4);

describe('H2: Seed administrator account security', () => {
  it('rejects identical admin and demo fan email addresses (case- and whitespace-insensitive)', async () => {
    const store = createInMemorySeedStore();

    await expect(
      seedConfiguredAccounts(
        store,
        {
          adminEmail: 'SameUser@Example.com',
          adminPassword: 'AdminSeedPassword!1',
          adminName: 'Match Admin',
          fanEmail: '  sameuser@example.com  ',
          fanPassword: 'FanSeedPassword!1',
          fanName: 'Demo Fan',
        },
        fastHash,
      ),
    ).rejects.toThrow(/distinct email/i);

    expect(store.users).toHaveLength(0);
  });

  it('refuses to promote an existing fan account to admin and leaves role and password untouched', async () => {
    const existingFanHash = await fastHash('ExistingFanSecret!1');
    const store = createInMemorySeedStore([
      {
        id: 'existing-fan-id',
        email: 'person@example.com',
        passwordHash: existingFanHash,
        name: 'Original Fan',
        role: 'fan',
      },
    ]);

    await expect(
      seedConfiguredAccounts(
        store,
        {
          adminEmail: 'PERSON@example.com',
          adminPassword: 'NewAdminPassword!1',
          adminName: 'Match Admin',
          fanEmail: 'fan@example.com',
          fanPassword: 'FanSeedPassword!1',
          fanName: 'Demo Fan',
        },
        fastHash,
      ),
    ).rejects.toThrow(/refusing to promote/i);

    expect(store.users).toHaveLength(1);
    expect(store.users[0]?.role).toBe('fan');
    expect(store.users[0]?.passwordHash).toBe(existingFanHash);
    expect(store.users[0]?.name).toBe('Original Fan');
  });

  it('refuses to use an existing admin account as demo fan without partial writes', async () => {
    const existingAdminHash = await fastHash('OldAdminSecret!1');
    const store = createInMemorySeedStore([
      {
        id: 'admin-1',
        email: 'boss@example.com',
        passwordHash: existingAdminHash,
        name: 'Boss',
        role: 'admin',
      },
    ]);

    await expect(
      seedConfiguredAccounts(
        store,
        {
          adminEmail: 'newadmin@example.com',
          adminPassword: 'NewAdminPassword!1',
          adminName: 'New Admin',
          fanEmail: 'boss@example.com',
          fanPassword: 'FanSeedPassword!1',
          fanName: 'Demo Fan',
        },
        fastHash,
      ),
    ).rejects.toThrow(/refusing to use an existing admin/i);

    // Preflight checks prevented creating newadmin@example.com before failing on boss@example.com.
    expect(store.users).toHaveLength(1);
    expect(store.users[0]?.role).toBe('admin');
    expect(store.users[0]?.passwordHash).toBe(existingAdminHash);
  });

  it('never retains an unknown previous password when updating an existing admin account', async () => {
    const unknownPassword = 'UnknownLegacyPassword!99';
    const unknownHash = await fastHash(unknownPassword);
    const configuredAdminPassword = 'ConfiguredAdminPassword!2';
    const store = createInMemorySeedStore([
      {
        id: 'admin-1',
        email: 'admin@example.com',
        passwordHash: unknownHash,
        name: 'Old Name',
        role: 'admin',
      },
    ]);

    const { admin, fan } = await seedConfiguredAccounts(
      store,
      {
        adminEmail: 'admin@example.com',
        adminPassword: configuredAdminPassword,
        adminName: 'Match Admin',
        fanEmail: 'fan@example.com',
        fanPassword: 'ConfiguredFanPassword!2',
        fanName: 'Demo Fan',
      },
      fastHash,
    );

    expect(admin.role).toBe('admin');
    expect(admin.name).toBe('Match Admin');
    expect(await bcrypt.compare(unknownPassword, admin.passwordHash)).toBe(false);
    expect(await bcrypt.compare(configuredAdminPassword, admin.passwordHash)).toBe(true);

    expect(fan.role).toBe('fan');
    expect(await bcrypt.compare('ConfiguredFanPassword!2', fan.passwordHash)).toBe(true);
  });

  it('creates distinct admin and demo fan accounts when starting from an empty database', async () => {
    const store = createInMemorySeedStore();

    const { admin, fan } = await seedConfiguredAccounts(
      store,
      {
        adminEmail: 'Admin@Example.com',
        adminPassword: 'AdminSeedPassword!3',
        adminName: 'Match Admin',
        fanEmail: 'Fan@Example.com',
        fanPassword: 'FanSeedPassword!3',
        fanName: 'Demo Fan',
      },
      fastHash,
    );

    expect(store.users).toHaveLength(2);
    expect(admin).toMatchObject({ email: 'admin@example.com', role: 'admin', name: 'Match Admin' });
    expect(fan).toMatchObject({ email: 'fan@example.com', role: 'fan', name: 'Demo Fan' });
    expect(await bcrypt.compare('AdminSeedPassword!3', admin.passwordHash)).toBe(true);
    expect(await bcrypt.compare('FanSeedPassword!3', fan.passwordHash)).toBe(true);
  });

  it('rejects placeholder or weak admin and demo fan passwords before touching store', async () => {
    const store = createInMemorySeedStore();

    await expect(
      seedConfiguredAccounts(
        store,
        {
          adminEmail: 'admin@example.com',
          adminPassword: 'replace-with-strong-admin-password',
          adminName: 'Match Admin',
          fanEmail: 'fan@example.com',
          fanPassword: 'FanSeedPassword!3',
          fanName: 'Demo Fan',
        },
        fastHash,
      ),
    ).rejects.toThrow(/ADMIN_PASSWORD.*placeholder|weak/i);

    await expect(
      seedConfiguredAccounts(
        store,
        {
          adminEmail: 'admin@example.com',
          adminPassword: 'AdminSeedPassword!3',
          adminName: 'Match Admin',
          fanEmail: 'fan@example.com',
          fanPassword: 'replace-with-strong-fan-password',
          fanName: 'Demo Fan',
        },
        fastHash,
      ),
    ).rejects.toThrow(/DEMO_FAN_PASSWORD.*placeholder|weak/i);

    expect(store.users).toHaveLength(0);
  });
});
