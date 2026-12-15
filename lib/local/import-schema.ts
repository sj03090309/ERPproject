import { z } from 'zod';
import { recordSchema } from '../security/workspace.ts';

export const mappingSchema=z.strictObject({
  version:z.literal(1), invoice:z.number().int().min(0).max(127), buyer:z.number().int().min(0).max(127),
  date:z.number().int().min(0).max(127), due:z.number().int().min(0).max(127), amount:z.number().int().min(0).max(127),
  vat:z.number().int().min(-1).max(127), amountMode:z.enum(['total','supply_vat']), dateMode:z.enum(['iso','excel']),
});
export const importRowSchema=z.strictObject({
  id:z.uuid(), rowNumber:z.number().int().positive(), key:z.string().max(1200),
  cells:z.array(z.string().max(10000)).max(128), nonce:z.string().min(32).max(100),
  issues:z.array(z.string().max(300)).max(30), record:recordSchema.nullable(),
  amendment:z.strictObject({reason:z.string().min(1).max(1000)}).optional(),
  /** 직접 적은 납품과 겹쳐 '빼 둔' 세금계산서의 짝(납품 ID). 사람이 넣기·빼기를 고르면 지운다. */
  pairedIds:z.array(z.uuid()).max(100).optional(),
  status:z.enum(['blocked','held','pending','registered']), lastError:z.string().max(500),
});
export const importBatchSchema=z.strictObject({
  id:z.uuid(), sourceHash:z.string().regex(/^[0-9a-f]{64}$/), sheet:z.string().max(1000),
  headers:z.array(z.string().max(10000)).max(128).default([]),
  mapping:mappingSchema, createdAt:z.iso.datetime(), rows:z.array(importRowSchema).max(5000),
});
export type ImportMapping=z.infer<typeof mappingSchema>;
export type ImportRow=z.infer<typeof importRowSchema>;
export type ImportBatch=z.infer<typeof importBatchSchema>;
