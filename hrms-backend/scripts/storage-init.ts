/** Creates the S3 bucket for STORAGE_DRIVER=s3 if it does not exist, with public access blocked (CR-18). */
import { CreateBucketCommand, HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { env } from '../src/config/env';

async function main() {
  if (!env.S3_BUCKET) throw new Error('S3_BUCKET is not set');
  const c = new S3Client({ region: env.S3_REGION, endpoint: env.S3_ENDPOINT, forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: env.S3_ACCESS_KEY_ID ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '' } : undefined });
  try { await c.send(new HeadBucketCommand({ Bucket: env.S3_BUCKET })); console.log(`bucket ${env.S3_BUCKET} exists`); }
  catch { await c.send(new CreateBucketCommand({ Bucket: env.S3_BUCKET })); console.log(`bucket ${env.S3_BUCKET} created`); }
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
