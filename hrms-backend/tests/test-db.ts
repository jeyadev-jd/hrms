/**
 * The test database. TEST_DATABASE_URL points a shard at its own copy (scripts/test-parallel.sh). The suite drops the
 * schema first, so any name other than hrms_test or hrms_test_<n> is refused.
 */
export const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgresql://hrms:hrms_dev_password@127.0.0.1:5544/hrms_test';
if (!/\/hrms_test(_\d+)?$/.test(TEST_DB)) throw new Error('TEST_DATABASE_URL must name hrms_test or hrms_test_<n>');
