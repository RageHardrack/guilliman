import {
  BASELINE_MIGRATION,
  planStartupMigrations,
} from '../../scripts/migrate-startup-plan';

/**
 * T1 / S12 (M2): the startup bootstrap must baseline an existing `db push`
 * production database once, then deploy versioned migrations. Every other
 * database shape simply runs `migrate deploy`, and no state ever plans
 * `db push`.
 */
describe('planStartupMigrations', () => {
  it('baselines 0_init and then deploys when app tables exist without migration history', () => {
    expect(
      planStartupMigrations({
        migrationsTableExists: false,
        appTablesExist: true,
      }),
    ).toEqual([
      { type: 'resolve-applied', migration: BASELINE_MIGRATION },
      { type: 'deploy' },
    ]);
  });

  it('only deploys on an empty database', () => {
    expect(
      planStartupMigrations({
        migrationsTableExists: false,
        appTablesExist: false,
      }),
    ).toEqual([{ type: 'deploy' }]);
  });

  it('only deploys when migration history already exists', () => {
    expect(
      planStartupMigrations({
        migrationsTableExists: true,
        appTablesExist: true,
      }),
    ).toEqual([{ type: 'deploy' }]);
  });

  it('only deploys when the history table exists without app tables', () => {
    expect(
      planStartupMigrations({
        migrationsTableExists: true,
        appTablesExist: false,
      }),
    ).toEqual([{ type: 'deploy' }]);
  });

  it('uses 0_init as the baseline migration and never plans db push', () => {
    expect(BASELINE_MIGRATION).toBe('0_init');

    for (const migrationsTableExists of [false, true]) {
      for (const appTablesExist of [false, true]) {
        const plan = planStartupMigrations({
          migrationsTableExists,
          appTablesExist,
        });
        const types = plan.map((step) => step.type);

        expect(types[types.length - 1]).toBe('deploy');
        expect(
          types.every(
            (type) => type === 'deploy' || type === 'resolve-applied',
          ),
        ).toBe(true);
      }
    }
  });
});
