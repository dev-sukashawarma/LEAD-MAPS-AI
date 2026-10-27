import { redirect } from 'next/navigation'
import { getCurrentUser, workspaceOf } from '@/lib/auth/current-user'
import { PauseBanner } from './pause-banner'
import { Sidebar } from './sidebar'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  // A login removed in Pengaturan still has a signed cookie: send it back to the login page.
  if (user && !workspaceOf(user)) redirect('/login')
  const username = user ?? 'Pengguna'
  return (
    <div className="min-h-screen">
      <Sidebar username={username} />
      <div className="md:pl-64">
        <main className="mx-auto max-w-7xl px-4 py-6 md:px-8 md:py-8">
          <PauseBanner />
          {children}
        </main>
      </div>
    </div>
  )
}
