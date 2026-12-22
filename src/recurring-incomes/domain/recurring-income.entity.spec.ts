import { describe, expect, it } from 'vitest';

import { RecurringIncome } from './recurring-income.entity';

describe('RecurringIncome Entity', () => {
  it('creates a valid RecurringIncome with the documented defaults', () => {
    const income = new RecurringIncome({
      userId: 'user-1',
      accountId: 'acc-1',
      name: '  Sueldo  ',
      amount: 1500,
      nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(income.name).toBe('Sueldo');
    expect(income.amount).toBe(1500);
    expect(income.currency).toBe('USD');
    expect(income.frequency).toBe('MONTHLY');
    expect(income.isActive).toBe(true);
    expect(income.isEstimated).toBe(false);
    expect(income.categoryId).toBeUndefined();
  });

  it('keeps an estimated amount and a category when provided', () => {
    const income = new RecurringIncome({
      id: 'ri-1',
      userId: 'user-1',
      accountId: 'acc-1',
      categoryId: 'cat-income',
      name: 'Freelance',
      amount: 800,
      isEstimated: true,
      currency: 'PEN',
      frequency: 'CUSTOM',
      customIntervalDays: 45,
      nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
      isActive: false,
    });

    expect(income.isEstimated).toBe(true);
    expect(income.categoryId).toBe('cat-income');
    expect(income.currency).toBe('PEN');
    expect(income.frequency).toBe('CUSTOM');
    expect(income.customIntervalDays).toBe(45);
    expect(income.isActive).toBe(false);
  });

  it('rejects missing owner, account, name or non-positive amount', () => {
    expect(
      () =>
        new RecurringIncome({
          userId: '',
          accountId: 'acc-1',
          name: 'Sueldo',
          amount: 100,
          nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
        }),
    ).toThrow();

    expect(
      () =>
        new RecurringIncome({
          userId: 'user-1',
          accountId: '',
          name: 'Sueldo',
          amount: 100,
          nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
        }),
    ).toThrow();

    expect(
      () =>
        new RecurringIncome({
          userId: 'user-1',
          accountId: 'acc-1',
          name: '',
          amount: 100,
          nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
        }),
    ).toThrow();

    expect(
      () =>
        new RecurringIncome({
          userId: 'user-1',
          accountId: 'acc-1',
          name: 'Sueldo',
          amount: 0,
          nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
        }),
    ).toThrow();
  });

  it('advances the due date with the shared recurrence rule', () => {
    const monthly = new RecurringIncome({
      userId: 'user-1',
      accountId: 'acc-1',
      name: 'Sueldo',
      amount: 1000,
      frequency: 'MONTHLY',
      nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
    });
    expect(monthly.calculateNextDueDate().toISOString().slice(0, 10)).toBe(
      '2027-01-15',
    );

    const custom = new RecurringIncome({
      userId: 'user-1',
      accountId: 'acc-1',
      name: 'Freelance',
      amount: 500,
      frequency: 'CUSTOM',
      nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
    });
    expect(custom.calculateNextDueDate().toISOString().slice(0, 10)).toBe(
      '2027-01-14',
    );
  });

  it('serializes to JSON including isEstimated', () => {
    const income = new RecurringIncome({
      id: 'ri-1',
      userId: 'user-1',
      accountId: 'acc-1',
      categoryId: 'cat-income',
      name: 'Sueldo',
      amount: 1000,
      isEstimated: true,
      currency: 'USD',
      frequency: 'MONTHLY',
      nextDueDate: new Date('2026-12-15T00:00:00.000Z'),
      isActive: true,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    expect(income.toJSON()).toEqual({
      id: 'ri-1',
      userId: 'user-1',
      accountId: 'acc-1',
      categoryId: 'cat-income',
      name: 'Sueldo',
      amount: 1000,
      isEstimated: true,
      currency: 'USD',
      frequency: 'MONTHLY',
      customIntervalDays: undefined,
      nextDueDate: '2026-12-15T00:00:00.000Z',
      isActive: true,
      taxCategory: 'NONE',
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });
  });
});
