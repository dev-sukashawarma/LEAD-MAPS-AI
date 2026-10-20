// Applies database migrations once, before the web app and the worker start.
import { getDb } from '@/lib/db/client'

getDb()
console.log('Database ready:', process.env.DATABASE_PATH ?? './data/leadmap.db')
