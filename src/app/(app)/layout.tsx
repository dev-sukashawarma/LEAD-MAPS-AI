import { getCurrentUser } from '@/lib/auth/current-user'
import { PauseBanner } from './pause-banner'
import { Sidebar } from './sidebar'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const username = (await getCurrentUser()) ?? 'Pengguna'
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
