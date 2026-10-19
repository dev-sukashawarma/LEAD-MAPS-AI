import { createDb } from '@/lib/db/client'

export function testDb() {
  return createDb(':memory:')
}