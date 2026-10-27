// Applies database migrations once, before the web app and the worker start: the main
// workspace and every workspace of the extra logins.
import { listWorkspaces, workspaceDb, workspaceDbPath } from '@/lib/workspaces'

for (const slug of listWorkspaces()) {
  workspaceDb(slug)
  console.log(`Database ready (${slug}):`, workspaceDbPath(slug))
}
