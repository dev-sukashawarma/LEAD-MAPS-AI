import { whatsappAccess } from '@/lib/sendwia/server-keys'
import { SettingsPage } from './settings-page'

export default async function Page() {
  return <SettingsPage access={await whatsappAccess()} />
}
